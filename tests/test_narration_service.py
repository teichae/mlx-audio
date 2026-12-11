"""CPU-only regression tests for narration API processing and job recovery."""

import tempfile
import unittest
import zipfile
from pathlib import Path

import numpy as np
from fastapi import HTTPException
from mlx_audio.narration import PCM, align_scenes, compact_narration, narration_cuts, split_script, write_json
from mlx_audio.narration_api import BUILTIN_PROFILES, NarrationRequest, NarrationService, TokenLimitError, VoiceProfile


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


class JobTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.calls = []

    async def asyncTearDown(self):
        self.temp.cleanup()

    async def run_job(self, speech, *, align=mock_align, **kwargs):
        service = NarrationService(speech, align, self.root)
        response = await service.submit(NarrationRequest(script="첫째.\n둘째.\n셋째.\n넷째.", **kwargs))
        job_id = response["job_id"]
        await service.tasks[job_id]
        return service, await service.status(job_id), await service.result(job_id)

    async def test_builtin_profiles_and_custom_collision(self):
        async def speech(request):
            self.fail("Listing profiles must not load or generate audio")
        service = NarrationService(speech, mock_align, self.root)
        profiles = (await service.list_profiles())["data"]
        self.assertEqual(len(profiles), 12)
        self.assertEqual(len({p["name"] for p in profiles}), 12)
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
