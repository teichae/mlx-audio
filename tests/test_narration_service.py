"""CPU-only regression tests for narration API processing and job recovery."""

import json
import runpy
import tempfile
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from fastapi import HTTPException
from pydantic import ValidationError
from mlx_audio.narration import PCM, align_scenes, compact_narration, narration_cuts, split_script, write_json
from mlx_audio.narration_api import BUILTIN_PROFILES, NarrationRequest, NarrationService, TokenLimitError, VoiceProfile, plan_narration


def wav_for(text):
    words = text.split()
    rate = 8000
    samples = np.zeros(rate * (len(words) + 1), dtype="<i2")
    for index, _ in enumerate(words):
        samples[index * rate + 2000:index * rate + 6000] = 2000
    return PCM(rate, 1, samples.tobytes()).encode()


async def mock_align(data, text, language, verbose):
    words = [{"text": word, "start_time": index + 0.25, "end_time": index + 0.75}
             for index, word in enumerate(text.split())]
    return words, "align-id"


class PCMTest(unittest.TestCase):
    def test_trim_preserves_samples_and_rebases(self):
        samples = np.zeros(8 * 8000, dtype="<i2")
        samples[8000:16000] = 2000
        samples[40000:56000] = -2000
        pcm = PCM(8000, 1, samples.tobytes())
        scenes = align_scenes(["첫째.", "둘째."], [
            {"text": "첫째", "start_time": 1, "end_time": 2},
            {"text": "둘째", "start_time": 5, "end_time": 7},
        ], 8)
        cuts = narration_cuts(pcm, scenes, True)
        compact, rebased, parts = compact_narration(pcm, cuts)
        self.assertAlmostEqual(compact.duration, 3.48)
        self.assertAlmostEqual(rebased[1]["start"], 1.32)
        self.assertEqual(PCM.join(parts).data, compact.data)
        result = np.frombuffer(compact.data, dtype="<i2")
        np.testing.assert_array_equal(result[result != 0], samples[samples != 0])
        self.assertEqual(PCM.read(pcm.encode()).data, pcm.data)
        self.assertEqual(compact_narration(pcm, narration_cuts(pcm, scenes, False))[0].data, pcm.data)

    def test_reject_bad_alignment(self):
        with self.assertRaises(ValueError):
            align_scenes(["첫째."], [{"text": "첫째", "start_time": 0, "end_time": 0}], 1)
        with self.assertRaises(ValueError):
            align_scenes(["첫째."], [{"text": "다른", "start_time": 0, "end_time": 1}], 1)
        self.assertEqual(split_script("첫째.\n\n둘째."), ["첫째.", "둘째."])


class ScenePlanTest(unittest.TestCase):
    def test_exclusive_inputs_and_invalid_directions(self):
        for body in ({}, {"script": "첫째.", "scenes": [{"text": "둘째."}]},
                     {"scenes": []}, {"scenes": [{"id": "../bad", "text": "첫째."}]},
                     {"scenes": [{"text": "첫째.", "instruct_mode": "replace"}]}):
            with self.subTest(body=body), self.assertRaises(ValidationError):
                NarrationRequest(**body)

    def test_grouping_inheritance_and_ids(self):
        profile = BUILTIN_PROFILES["sohee-bright"]
        options = NarrationRequest(scenes=[
            {"id": "intro", "text": "첫째.", "instruct": "Curious."},
            {"id": "detail", "text": "둘째.", "instruct": "Natural."},
            {"text": "셋째.", "instruct": "Natural."},
            {"id": "sale", "text": "넷째.", "instruct": "Curious."},
            {"id": "outro", "text": "다섯째."},
        ])
        groups = plan_narration(options, profile, 2)
        self.assertEqual([[s.id for s in g] for g in groups],
                         [["intro"], ["detail", "scene_003"], ["sale"], ["outro"]])
        self.assertTrue(groups[0][0].effective_instruct.startswith(profile.instruct))
        self.assertTrue(groups[0][0].effective_instruct.endswith("Curious."))
        self.assertEqual(groups[-1][0].effective_instruct, profile.instruct)
        self.assertEqual(len(plan_narration(options, profile, 1)), 5)
        replaced = NarrationRequest(scenes=[
            {"text": "첫째.", "instruct": "Calm.", "instruct_mode": "replace"}
        ])
        self.assertEqual(plan_narration(replaced, profile, 2)[0][0].effective_instruct, "Calm.")

    def test_duplicate_auto_id_length_and_unsupported_model(self):
        profile = BUILTIN_PROFILES["sohee-bright"]
        for body in (
            {"scenes": [{"id": "scene_002", "text": "첫째."}, {"text": "둘째."}]},
            {"scenes": [{"text": " ... "}]},
            {"scenes": [{"text": "a" * 9000}, {"text": "b" * 9000}]},
            {"scenes": [{"text": "첫째.", "instruct": "x" * 2000}]},
        ):
            with self.subTest(body=str(body)[:100]), self.assertRaises(ValueError):
                plan_narration(NarrationRequest(**body), profile, 2)
        small = VoiceProfile(name="small", model="mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit")
        with self.assertRaises(ValueError):
            plan_narration(NarrationRequest(scenes=[{"text": "첫째.", "instruct": "Calm."}]), small, 2)
        self.assertEqual(plan_narration(NarrationRequest(script="첫째."), small, 2)[0][0].effective_instruct, "")


class ClientPayloadTest(unittest.TestCase):
    def test_scene_and_request_file(self):
        client = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/narration_client.py"))
        build = client["job_payload"]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "scenes.json"
            scenes = [{"id": "intro", "text": "첫째.", "instruct": "Curious."}]
            path.write_text(json.dumps(scenes), encoding="utf-8")
            args = SimpleNamespace(request_file=None, scenes_file=path, script_file=None,
                                   profile="sohee-bright", project_name=None, chunk_lines=None,
                                   max_tokens=None, max_retries=0, alignment_language=None,
                                   no_align=None, no_trim=None, verbose=None)
            body = build(args)
            self.assertEqual(body["scenes"], scenes)
            self.assertEqual(body["voice_profile"], "sohee-bright")
            self.assertEqual(body["max_retries"], 0)
            self.assertNotIn("script", body)
            full = {"voice_profile": "sohee-bright", "scenes": scenes, "max_retries": 0}
            path.write_text(json.dumps(full), encoding="utf-8")
            args.request_file = path
            with self.assertRaises(ValueError):
                build(args)
            args.profile = args.max_retries = None
            self.assertEqual(build(args), full)


class JobTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.calls = []

    async def asyncTearDown(self):
        self.temp.cleanup()

    async def run_job(self, speech, *, align=mock_align, **kwargs):
        service = NarrationService(speech, align, self.root)
        if "scenes" not in kwargs and "script" not in kwargs:
            kwargs["script"] = "첫째.\n둘째.\n셋째.\n넷째."
        response = await service.submit(NarrationRequest(**kwargs))
        job_id = response["job_id"]
        await service.tasks[job_id]
        return service, await service.status(job_id), await service.result(job_id)

    async def test_builtin_profiles_and_custom_collision(self):
        async def speech(request):
            self.fail("Listing profiles must not load or generate audio")
        service = NarrationService(speech, mock_align, self.root)
        profiles = (await service.list_profiles())["data"]
        self.assertEqual(len(profiles), 18)
        self.assertEqual(len({p["name"] for p in profiles}), 18)
        expected = {"seed": 42, "temperature": 0.95, "top_p": 0.95,
                    "top_k": 40, "repetition_penalty": 1.0, "max_tokens": 512,
                    "chunk_lines": 2, "lang_code": "korean"}
        for profile in profiles:
            self.assertTrue(profile["instruct"])
            self.assertEqual({key: profile[key] for key in expected}, expected)
            self.assertEqual((await service.get_profile(profile["name"])).model_dump(), profile)
        self.assertEqual(BUILTIN_PROFILES["gaming-ryan"].voice, "ryan")
        self.assertEqual(BUILTIN_PROFILES["news-aiden"].voice, "aiden")
        with self.assertRaises(HTTPException) as caught:
            await service.create_profile(VoiceProfile(name="camera-news"))
        self.assertEqual(caught.exception.status_code, 409)
        custom = VoiceProfile(name="camera-news", seed=123)
        write_json(service.profile_dir() / "camera-news.json", custom.model_dump())
        self.assertEqual((await service.get_profile("camera-news")).seed, 123)
        matching = [p for p in (await service.list_profiles())["data"] if p["name"] == "camera-news"]
        self.assertEqual(matching, [custom.model_dump()])

    async def test_success_and_persistent_profile(self):
        async def speech(request):
            self.calls.append(request)
            return wav_for(request["input"]), "tts-id"
        service, state, result = await self.run_job(speech, max_retries=0)
        self.assertEqual(state["status"], "completed")
        self.assertTrue(result["complete"])
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(self.calls[0]["temperature"], 0.95)
        self.assertEqual(self.calls[0]["seed"], 42)
        self.assertEqual(self.calls[1]["seed"], 42)
        self.assertEqual(len(result["scenes"]), 4)
        directory = service.job_dir(state["job_id"])
        with zipfile.ZipFile(directory / "result.zip") as bundle:
            self.assertIn("segments/scene_004.wav", bundle.namelist())
            self.assertIn("narration.srt", bundle.namelist())
            pcm = PCM.read(bundle.read("narration.wav"))
            self.assertAlmostEqual(pcm.duration, result["duration"])
        await service.create_profile(VoiceProfile(name="test-profile", seed=123))
        restarted = NarrationService(speech, mock_align, self.root)
        self.assertEqual((await restarted.get_profile("test-profile")).seed, 123)
        self.assertEqual((await restarted.status(state["job_id"]))["status"], "completed")

    async def test_scene_directions_and_exported_ids(self):
        async def speech(request):
            self.calls.append(request)
            return wav_for(request["input"]), "tts-id"
        inputs = [
            {"id": "intro", "text": "같은문장.", "instruct": "Curious."},
            {"id": "detail", "text": "둘째.", "instruct": "Natural."},
            {"id": "detail2", "text": "셋째.", "instruct": "Natural."},
            {"id": "sale", "text": "같은문장.", "instruct": "Clear.", "instruct_mode": "replace"},
        ]
        service, state, result = await self.run_job(speech, scenes=inputs, voice_profile="sohee-bright", max_retries=0)
        self.assertEqual(state["status"], "completed")
        self.assertEqual(state["total_groups"], 3)
        self.assertEqual([r["input"] for r in self.calls], ["같은문장.", "둘째. 셋째.", "같은문장."])
        self.assertTrue(self.calls[0]["instruct"].endswith("Curious."))
        self.assertTrue(self.calls[1]["instruct"].endswith("Natural."))
        self.assertEqual(self.calls[2]["instruct"], "Clear.")
        self.assertTrue(all(r["seed"] == 42 and r["voice"] == "sohee" and r["temperature"] == 0.95 for r in self.calls))
        ids = [s["id"] for s in inputs]
        self.assertEqual([s["id"] for s in result["scenes"]], ids)
        self.assertEqual([s["id"] for s in result["originalScenes"]], ids)
        self.assertEqual(result["generatedSceneIds"], ids)
        self.assertEqual(result["scenes"][0]["effectiveInstruct"], self.calls[0]["instruct"])
        self.assertEqual(result["generation"]["chunks"][1]["sceneIds"], ["detail", "detail2"])
        self.assertEqual(result["generation"]["attempts"][2]["sceneIds"], ["sale"])
        with zipfile.ZipFile(service.job_dir(state["job_id"]) / "result.zip") as bundle:
            manifest = json.loads(bundle.read("narration.json"))
            for index, scene in enumerate(manifest["scenes"], 1):
                self.assertEqual(scene["segmentFile"], f"segments/scene_{index:03}.wav")
                audio = PCM.read(bundle.read(scene["segmentFile"]))
                self.assertAlmostEqual(audio.duration, scene["cutEnd"] - scene["cutStart"])

    async def test_scene_fallback_preserves_directions_and_partial_ids(self):
        async def speech(request):
            self.calls.append(request)
            if request["input"] in {"둘째. 셋째.", "셋째."}:
                raise TokenLimitError("limit")
            return wav_for(request["input"]), "tts-id"
        inputs = [{"id": "intro", "text": "첫째."},
                  {"id": "detail", "text": "둘째.", "instruct": "Calm."},
                  {"id": "end", "text": "셋째.", "instruct": "Calm."}]
        _, state, result = await self.run_job(speech, scenes=inputs, max_retries=1)
        self.assertEqual(state["status"], "partial")
        self.assertEqual(result["generatedSceneIds"], ["intro", "detail"])
        self.assertEqual([s["id"] for s in result["plannedScenes"]], ["intro", "detail", "end"])
        self.assertEqual([s["id"] for s in result["scenes"]], ["intro", "detail"])
        self.assertTrue(all(r["instruct"].endswith("Calm.") for r in self.calls[1:]))
        self.assertTrue(result["generation"]["attempts"][-1]["fallback"])
        self.assertEqual(result["generation"]["attempts"][-1]["sceneIds"], ["end"])

    async def test_invalid_scene_plan_rejected_before_job_creation(self):
        async def speech(request):
            self.fail("Invalid scene plans must not infer")
        service = NarrationService(speech, mock_align, self.root)
        with self.assertRaises(HTTPException) as caught:
            await service.submit(NarrationRequest(scenes=[
                {"id": "same", "text": "첫째."}, {"id": "same", "text": "둘째."}
            ]))
        self.assertEqual(caught.exception.status_code, 422)
        self.assertFalse((self.root / "jobs").exists())

    async def test_history_and_request_snapshot(self):
        async def speech(request):
            return wav_for(request["input"]), "tts-id"
        service, state, _ = await self.run_job(speech, project_name="history-test")
        listed = await service.list_jobs()
        self.assertEqual(listed["total"], 1)
        self.assertEqual(listed["data"][0]["job_id"], state["job_id"])
        self.assertEqual((await service.list_jobs(limit=1, offset=1))["data"], [])
        snapshot = await service.job_request(state["job_id"])
        self.assertEqual(snapshot["request"]["project_name"], "history-test")
        self.assertEqual(snapshot["profile"]["seed"], 42)
        restarted = NarrationService(speech, mock_align, self.root)
        self.assertEqual((await restarted.list_jobs())["data"][0]["status"], "completed")
        with self.assertRaises(HTTPException):
            await service.list_jobs(limit=101)

    async def test_revision_reuses_grouped_raw_scenes_and_preserves_parent(self):
        aligned_calls = []
        async def speech(request):
            self.calls.append(request)
            return wav_for(request["input"]), f"tts-{len(self.calls)}"
        async def align(data, text, language, verbose):
            aligned_calls.append(text)
            return await mock_align(data, text, language, verbose)
        inputs = [{"id": "intro", "text": "첫째."}, {"id": "detail", "text": "둘째."},
                  {"id": "end", "text": "셋째."}]
        service, parent, original = await self.run_job(speech, align=align, scenes=inputs,
                                                       voice_profile="sohee-bright", max_retries=0)
        parent_dir = service.job_dir(parent["job_id"])
        parent_zip = (parent_dir / "result.zip").read_bytes()
        source_pcm = PCM.read((parent_dir / "original.wav").read_bytes())
        from mlx_audio.narration import reusable_scene_audio
        expected = reusable_scene_audio(source_pcm, original, "detail")
        self.calls.clear()
        aligned_calls.clear()
        from mlx_audio.narration_api import NarrationScene
        created = await service.regenerate(parent["job_id"], "detail", NarrationScene(
            id="detail", text="둘째 내용 변경.", instruct="Calm.", instruct_mode="replace"))
        await service.tasks[created["job_id"]]
        state = await service.status(created["job_id"])
        result = await service.result(created["job_id"])
        self.assertEqual(state["status"], "completed")
        self.assertEqual(state["parent_job_id"], parent["job_id"])
        self.assertEqual([call["input"] for call in self.calls], ["둘째 내용 변경."])
        self.assertEqual(self.calls[0]["instruct"], "Calm.")
        self.assertEqual(aligned_calls, ["둘째 내용 변경."])
        self.assertEqual(result["revision"]["reusedSceneIds"], ["intro", "end"])
        self.assertEqual(result["generatedSceneIds"], ["intro", "detail", "end"])
        self.assertEqual([s["id"] for s in result["scenes"]], ["intro", "detail", "end"])
        self.assertEqual(result["voiceProfile"], original["voiceProfile"])
        self.assertEqual(len(result["generation"]["attempts"]), 1)
        revision_dir = service.job_dir(created["job_id"])
        for number, scene_id in ((1, "intro"), (3, "end")):
            actual = PCM.read((revision_dir / "chunks" / f"chunk_{number:03}.wav").read_bytes())
            self.assertEqual(actual.data, expected[scene_id][0].data)
        self.assertEqual((parent_dir / "result.zip").read_bytes(), parent_zip)
        self.assertGreater(result["scenes"][2]["start"], original["scenes"][2]["start"])
        self.assertEqual((await service.list_jobs())["total"], 2)

        # A subsequent revision can reuse the first revision's reconstructed PCM.
        self.calls.clear()
        created2 = await service.regenerate(created["job_id"], "intro", NarrationScene(
            text="새로운 첫째.", instruct="Bright."))
        await service.tasks[created2["job_id"]]
        self.assertEqual((await service.status(created2["job_id"]))["status"], "completed")
        self.assertEqual([call["input"] for call in self.calls], ["새로운 첫째."])

    async def test_revision_rejects_unaligned_source_and_mismatched_id(self):
        from mlx_audio.narration_api import NarrationScene
        async def speech(request):
            return wav_for(request["input"]), "tts-id"
        service, parent, _ = await self.run_job(speech, auto_align=False)
        with self.assertRaises(HTTPException) as caught:
            await service.regenerate(parent["job_id"], "scene_001", NarrationScene(text="변경."))
        self.assertEqual(caught.exception.status_code, 409)
        service, parent, _ = await self.run_job(speech, auto_align=True)
        with self.assertRaises(HTTPException) as caught:
            await service.regenerate(parent["job_id"], "scene_001", NarrationScene(id="different", text="변경."))
        self.assertEqual(caught.exception.status_code, 422)

    async def test_retry_only_failed_group(self):
        async def speech(request):
            self.calls.append(request)
            if request["input"] == "셋째. 넷째." and request["seed"] == 42:
                raise TokenLimitError("limit", "failed-id")
            return wav_for(request["input"]), "tts-id"
        _, state, result = await self.run_job(speech)
        self.assertEqual(state["status"], "completed")
        self.assertEqual([r["seed"] for r in self.calls], [42, 42, 43])
        self.assertEqual([a["outcome"] for a in result["generation"]["attempts"]], ["success", "limit", "success"])

    async def test_fallback_and_partial(self):
        async def speech(request):
            self.calls.append(request)
            if request["input"] in {"셋째. 넷째.", "넷째."}:
                raise TokenLimitError("limit")
            return wav_for(request["input"]), "tts-id"
        _, state, result = await self.run_job(speech)
        self.assertEqual(state["status"], "partial")
        self.assertFalse(result["complete"])
        self.assertEqual(state["completed_groups"], 1)
        self.assertEqual(len(result["scenes"]), 3)
        self.assertEqual([s["text"] for s in result["scenes"]], ["첫째.", "둘째.", "셋째."])

    async def test_alignment_error_keeps_raw_wav(self):
        async def speech(request):
            return wav_for(request["input"]), "tts-id"
        async def bad_align(*args):
            raise ValueError("alignment failure")
        _, state, result = await self.run_job(speech, align=bad_align)
        self.assertEqual(state["status"], "partial")
        self.assertIn("original.wav", result["files"])
        self.assertNotIn("narration.srt", result["files"])
        self.assertNotIn("narration.wav", result["files"])
        self.assertEqual(result["scenes"], [])

    async def test_audio_only(self):
        async def speech(request):
            return wav_for(request["input"]), "tts-id"
        async def forbidden_align(*args):
            self.fail("Audio-only job must not run alignment")
        _, state, result = await self.run_job(speech, align=forbidden_align, auto_align=False)
        self.assertEqual(state["status"], "completed")
        self.assertIn("narration.wav", result["files"])
        self.assertNotIn("narration.srt", result["files"])


if __name__ == "__main__":
    unittest.main()
