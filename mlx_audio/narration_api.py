"""Local, single-process narration jobs and reusable voice profiles."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import re
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Awaitable, Callable, Literal
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from mlx_audio.narration import (
    PCM, align_scenes, normalized, speech_text, split_script, write_bundle, write_json, reusable_scene_audio,
)

ALIGNER = "mlx-community/Qwen3-ForcedAligner-0.6B-8bit"
MAX_ACTIVE_JOBS = 4
MAX_SCENES = 120
MAX_AUDIO_SECONDS = 1800
PROFILE_PATTERN = r"^[a-z0-9][a-z0-9_-]{0,63}$"
TERMINAL = {"completed", "partial", "failed", "interrupted"}


class VoiceProfile(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=PROFILE_PATTERN)
    model: Literal[
        "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
        "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit",
    ] = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit"
    voice: str = Field(default="sohee", min_length=1, max_length=80)
    lang_code: str = Field(default="korean", min_length=1, max_length=30)
    instruct: str = Field(default="", max_length=2000)
    seed: int = Field(default=42, ge=0, le=2**32 - 1, strict=True)
    temperature: float = Field(default=0.95, ge=0, le=2, allow_inf_nan=False)
    top_p: float = Field(default=0.95, gt=0, le=1, allow_inf_nan=False)
    top_k: int = Field(default=40, ge=0, le=4096)
    repetition_penalty: float = Field(default=1, ge=1, le=2, allow_inf_nan=False)
    max_tokens: int = Field(default=512, ge=1, le=3750)
    chunk_lines: int = Field(default=2, ge=1, le=4)


BUILTIN = VoiceProfile(
    name="gaming-sohee",
    instruct="Speak with bright, lively energy, expressive intonation and a brisk but clearly articulated pace. Sound excited without shouting.",
)


# Keep the tested decoding parameters identical across presets. Style is
# controlled with Instruct, not by lowering temperature. Ryan/Aiden are
# English-native speakers and their Korean pronunciation is experimental.
BUILTIN_PROFILES = {
    profile.name: profile
    for profile in (
        BUILTIN,
        VoiceProfile(
            name="sohee-bright",
            instruct="Use a bright, clear, approachable Korean female speaking voice with natural articulation and a consistent speaker identity.",
        ),
        VoiceProfile(
            name="sohee-natural",
            instruct="Use a natural, friendly Korean female conversational voice with clear articulation and a consistent speaker identity.",
        ),
        VoiceProfile(
            name="sohee-professional",
            instruct="Use a composed, credible Korean female speaking voice with clear pronunciation and a consistent speaker identity.",
        ),
        VoiceProfile(
            name="sohee-soft",
            instruct="Use a warm, gentle Korean female speaking voice with natural articulation and a consistent speaker identity.",
        ),
        VoiceProfile(
            name="ryan-natural",
            voice="ryan",
            instruct="Speak in clear natural Korean with a friendly male conversational voice and a consistent speaker identity.",
        ),
        VoiceProfile(
            name="aiden-professional",
            voice="aiden",
            instruct="Speak in clear natural Korean with a composed, professional male speaking voice and a consistent speaker identity.",
        ),
        VoiceProfile(
            name="gaming-shorts",
            instruct="Speak like a lively Korean short-form gaming presenter. Open with a compelling hook, maintain a brisk rhythm, emphasize surprising features and important words, and finish with a clear punch. Keep articulation crisp and avoid shouting or exaggerated reactions.",
        ),
        VoiceProfile(
            name="gaming-longform",
            instruct="Speak like a friendly Korean gaming channel host. Use a natural conversational rhythm, moderate pace, warm engaging tone, and subtle changes in intonation. Pause briefly at sentence boundaries. Explain details clearly without sounding like an advertisement.",
        ),
        VoiceProfile(
            name="gaming-sale",
            instruct="Present game sale information in a bright, confident, informative tone. Clearly articulate game names, prices, discount percentages and dates. Give important numbers natural emphasis, maintain a brisk but understandable pace, and avoid exaggerated sales hype.",
        ),
        VoiceProfile(
            name="gaming-review",
            instruct="Speak like a thoughtful Korean game reviewer. Use a relaxed, expressive conversational tone, balanced pacing and nuanced emphasis. Sound genuinely interested when discussing strengths and measured when discussing drawbacks. Avoid overacting.",
        ),
        VoiceProfile(
            name="gaming-hype",
            instruct="Deliver an energetic gaming trailer-style narration with rising excitement, dynamic intonation and confident emphasis on action and discovery. Keep the speech intelligible, controlled and natural. Do not scream, whisper, sing or add sound effects.",
        ),
        VoiceProfile(
            name="camera-news",
            instruct="Speak like a professional Korean camera and technology news presenter. Use a calm, neutral and credible tone with steady pacing, clean pronunciation and restrained emphasis. Articulate camera names, lens specifications, numbers and dates precisely. Distinguish confirmed facts from rumors through measured delivery, without dramatization.",
        ),
        VoiceProfile(
            name="camera-review",
            instruct="Speak like a knowledgeable and approachable Korean photography equipment reviewer. Use warm, natural conversation, moderate pacing and clear technical pronunciation. Emphasize practical differences, shooting experience and important specifications without sounding promotional.",
        ),
        VoiceProfile(
            name="tech-explainer",
            instruct="Speak like a patient Korean technology educator. Use a clear, confident and friendly tone, steady moderate pacing and brief natural pauses between ideas. Pronounce technical terms and numbers carefully, and emphasize cause and effect without sounding robotic.",
        ),
        VoiceProfile(
            name="documentary",
            instruct="Narrate in a composed, immersive documentary style. Use a warm, understated and reflective tone with deliberate pacing, natural breathing and gentle emphasis. Maintain clarity and emotional restraint, avoiding whispers or theatrical exaggeration.",
        ),
        VoiceProfile(
            name="gaming-ryan",
            voice="ryan",
            instruct="Speak in clear natural Korean as an engaging male gaming presenter. Maintain a confident conversational rhythm, lively but controlled energy and precise articulation. Avoid exaggerated accents, shouting and added sound effects.",
        ),
        VoiceProfile(
            name="news-aiden",
            voice="aiden",
            instruct="Speak in clear natural Korean as a male technology news presenter. Use a composed, neutral and professional tone, moderate pacing and precise pronunciation of names, technical terms and numbers. Avoid exaggerated emotions.",
        ),
    )
}


class NarrationScene(BaseModel):
    """One editing scene; the direction is never part of the spoken text."""

    model_config = ConfigDict(extra="forbid")
    id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
    text: str = Field(min_length=1, max_length=16000)
    instruct: str | None = Field(default=None, max_length=2000)
    instruct_mode: Literal["append", "replace"] = "append"

    @model_validator(mode="after")
    def validate_direction(self):
        if self.instruct_mode == "replace" and not (self.instruct or "").strip():
            raise ValueError("replace requires a nonempty scene instruct")
        return self


class NarrationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    project_name: str = Field(default="narration", min_length=1, max_length=120)
    voice_profile: str = Field(default="gaming-sohee", pattern=PROFILE_PATTERN)
    script: str | None = Field(default=None, min_length=1, max_length=16000)
    scenes: list[NarrationScene] | None = Field(default=None, min_length=1, max_length=MAX_SCENES)
    chunk_lines: int | None = Field(default=None, ge=1, le=4)
    max_tokens: int | None = Field(default=None, ge=1, le=3750)
    max_retries: int = Field(default=2, ge=0, le=3)
    auto_align: bool = True
    alignment_language: Literal[
        "korean", "english", "chinese", "german", "french", "spanish",
        "italian", "portuguese", "russian",
    ] = "korean"
    trim_silence: bool = True
    export_srt: bool = True
    export_segments: bool = True
    verbose: bool = False


    @model_validator(mode="after")
    def validate_input(self):
        if (self.script is None) == (self.scenes is None):
            raise ValueError("Provide exactly one of script or scenes")
        return self


@dataclass(frozen=True)
class PlannedScene:
    id: str
    text: str
    instruct: str | None
    instruct_mode: str
    effective_instruct: str

    def metadata(self) -> dict:
        return {
            "id": self.id,
            "text": self.text,
            "instruct": self.instruct,
            "instructMode": self.instruct_mode,
            "effectiveInstruct": self.effective_instruct,
        }


def plan_narration(options: NarrationRequest, profile: VoiceProfile, lines: int) -> list[list[PlannedScene]]:
    """Group consecutive scenes only when their effective directions match."""
    if not 1 <= lines <= 4:
        raise ValueError("chunk_lines must be 1-4")
    structured = options.scenes is not None
    scenes = options.scenes if structured else [
        NarrationScene(text=text) for text in split_script(options.script or "")
    ]
    if not scenes or len(scenes) > MAX_SCENES:
        raise ValueError(f"Script requires 1-{MAX_SCENES} nonempty text scenes")
    if sum(len(scene.text) for scene in scenes) + len(scenes) - 1 > 16000:
        raise ValueError("Total scene text exceeds 16000 characters")
    seen = set()
    groups: list[list[PlannedScene]] = []
    for index, scene in enumerate(scenes, 1):
        text = speech_text([scene.text]) if structured else scene.text
        if not normalized(text):
            raise ValueError(f"Scene {index} requires letters or numbers")
        scene_id = scene.id or f"scene_{index:03}"
        if scene_id in seen:
            raise ValueError(f"Duplicate scene ID: {scene_id}")
        seen.add(scene_id)
        direction = (scene.instruct or "").strip() or None
        base = profile.instruct
        if direction and scene.instruct_mode == "replace":
            effective = direction
        elif direction and base.strip():
            effective = (
                base.rstrip()
                + "\nFor this scene, prioritize the following delivery direction "
                "while maintaining the same speaker identity: "
                + direction
            )
        else:
            effective = direction or base
        if len(effective) > 2000:
            raise ValueError(f"Scene {scene_id}: combined instruct exceeds 2000 characters")
        if "0.6B" in profile.model and effective.strip():
            raise ValueError("0.6B CustomVoice does not support instruct; select a 1.7B profile")
        planned = PlannedScene(scene_id, text, direction, scene.instruct_mode, effective)
        if (not groups or len(groups[-1]) >= lines
                or groups[-1][0].effective_instruct != effective):
            groups.append([])
        groups[-1].append(planned)
    return groups


class TokenLimitError(RuntimeError):
    def __init__(self, message: str, request_id: str | None = None):
        super().__init__(message)
        self.request_id = request_id


class Interrupted(RuntimeError):
    pass


Speech = Callable[[dict], Awaitable[tuple[bytes, str]]]
Align = Callable[[bytes, str, str, bool], Awaitable[tuple[list[dict], str]]]


def retry_request(initial: dict, attempt: int) -> dict:
    request = dict(initial)
    if attempt:
        request["seed"] = (request["seed"] + attempt) % 2**32
    if attempt >= 2:
        request["temperature"] = max(request["temperature"], 0.7)
        request["repetition_penalty"] = max(request["repetition_penalty"], 1.05)
    return request


async def local_only(request: Request) -> None:
    # Keep new disk-writing endpoints local, even if the existing API is
    # configured with permissive CORS. Reject arbitrary browser origins.
    try:
        local = request.client is not None and ipaddress.ip_address(request.client.host).is_loopback
    except ValueError:
        local = False
    origin = request.headers.get("origin")
    if not local or (origin and urlparse(origin).hostname not in {"localhost", "127.0.0.1", "::1"}):
        raise HTTPException(403, "Narration API is local-only")


class NarrationService:
    def __init__(self, speech: Speech, align: Align, root: Path | None = None):
        self.speech, self.align = speech, align
        self.root = root or Path(os.environ.get("MLX_AUDIO_NARRATION_DIR", "~/.mlx-audio/narrations")).expanduser()
        self.tasks: dict[str, asyncio.Task] = {}
        self.lock = asyncio.Lock()
        self.closing = False
        self.router = APIRouter(prefix="/v1/audio", dependencies=[Depends(local_only)])
        self.router.add_api_route("/voice-profiles", self.list_profiles, methods=["GET"])
        self.router.add_api_route("/voice-profiles", self.create_profile, methods=["POST"], status_code=201)
        self.router.add_api_route("/voice-profiles/{name}", self.get_profile, methods=["GET"])
        self.router.add_api_route("/narrations", self.submit, methods=["POST"], status_code=202)
        self.router.add_api_route("/narrations", self.list_jobs, methods=["GET"])
        self.router.add_api_route("/narrations/{job_id}/request", self.job_request, methods=["GET"])
        self.router.add_api_route("/narrations/{job_id}/scenes/{scene_id}/regenerate", self.regenerate, methods=["POST"], status_code=202)
        self.router.add_api_route("/narrations/{job_id}", self.status, methods=["GET"])
        self.router.add_api_route("/narrations/{job_id}/result", self.result, methods=["GET"])
        self.router.add_api_route("/narrations/{job_id}/download", self.download, methods=["GET"])
        self.router.add_api_route("/narrations/{job_id}/files/{name:path}", self.artifact, methods=["GET"])

    def profile_dir(self) -> Path:
        path = self.root / "voice_profiles"
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
        return path

    async def list_profiles(self) -> dict:
        # Preserve custom profiles created before new built-in names were added.
        profiles = dict(BUILTIN_PROFILES)
        for path in sorted(self.profile_dir().glob("*.json")):
            profile = VoiceProfile.model_validate_json(path.read_text(encoding="utf-8"))
            if profile.name != BUILTIN.name:
                profiles[profile.name] = profile
        return {"data": [profile.model_dump() for profile in profiles.values()]}

    async def get_profile(self, name: str) -> VoiceProfile:
        if name == BUILTIN.name:
            return BUILTIN
        if not re.fullmatch(PROFILE_PATTERN, name):
            raise HTTPException(404, "Voice profile not found")
        path = self.profile_dir() / f"{name}.json"
        if path.is_file():
            return VoiceProfile.model_validate_json(path.read_text(encoding="utf-8"))
        if name in BUILTIN_PROFILES:
            return BUILTIN_PROFILES[name]
        raise HTTPException(404, "Voice profile not found")

    async def create_profile(self, profile: VoiceProfile) -> VoiceProfile:
        path = self.profile_dir() / f"{profile.name}.json"
        if profile.name in BUILTIN_PROFILES or path.exists():
            raise HTTPException(409, "Voice profile already exists")
        if "0.6B" in profile.model and profile.instruct.strip():
            raise HTTPException(422, "0.6B CustomVoice does not support instruct")
        write_json(path, profile.model_dump())
        return profile

    def job_dir(self, job_id: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{32}", job_id):
            raise HTTPException(404, "Narration job not found")
        path = self.root / "jobs" / job_id
        if not (path / "job.json").is_file():
            raise HTTPException(404, "Narration job not found")
        return path

    def save(self, directory: Path, state: dict, **changes) -> None:
        state.update(changes, updated_at=time.time())
        write_json(directory / "job.json", state)

    async def status(self, job_id: str) -> dict:
        directory = self.job_dir(job_id)
        state = json.loads((directory / "job.json").read_text(encoding="utf-8"))
        if state["status"] not in TERMINAL and job_id not in self.tasks:
            self.save(directory, state, status="interrupted", phase="done",
                      error="Server restarted before the job finished")
        return state

    async def list_jobs(self, limit: int = 30, offset: int = 0) -> dict:
        if not 1 <= limit <= 100 or offset < 0:
            raise HTTPException(422, "limit must be 1-100 and offset nonnegative")
        jobs = []
        for path in (self.root / "jobs").glob("*/job.json"):
            try:
                if not re.fullmatch(r"[0-9a-f]{32}", path.parent.name):
                    continue
                state = await self.status(path.parent.name)
                jobs.append(state)
            except (OSError, ValueError, KeyError, HTTPException):
                continue
        jobs.sort(key=lambda item: (item.get("created_at", 0), item["job_id"]), reverse=True)
        return {"data": jobs[offset:offset+limit], "total": len(jobs), "limit": limit, "offset": offset}

    async def job_request(self, job_id: str) -> dict:
        path = self.job_dir(job_id) / "request.json"
        if not path.is_file():
            raise HTTPException(404, "Job request not found")
        return json.loads(path.read_text(encoding="utf-8"))

    async def regenerate(self, job_id: str, scene_id: str, scene: NarrationScene) -> dict:
        """Create an immutable revision; the source job is never overwritten."""
        source_state = await self.status(job_id)
        if source_state["status"] != "completed":
            raise HTTPException(409, "Only completed jobs can be revised")
        result = await self.result(job_id)
        snapshot = await self.job_request(job_id)
        planned = result.get("plannedScenes", [])
        ids = result.get("generatedSceneIds", [])
        if (not result.get("complete") or not result.get("alignmentComplete")
                or not planned or [item.get("id") for item in planned] != ids
                or [item.get("id") for item in result.get("originalScenes", [])] != ids
                or not (self.job_dir(job_id) / "original.wav").is_file()):
            raise HTTPException(409, "Source job requires complete scene IDs, raw audio and alignment")
        if scene_id not in ids:
            raise HTTPException(404, "Scene not found")
        if scene.id is not None and scene.id != scene_id:
            raise HTTPException(422, "Replacement ID must match source scene ID")
        scenes = [
            dict(id=item["id"], text=item["text"], instruct=item.get("instruct"),
                 instruct_mode=item.get("instructMode", "append"))
            if item["id"] != scene_id else {**scene.model_dump(), "id": scene_id}
            for item in planned
        ]
        profile = VoiceProfile.model_validate(snapshot["profile"])
        try:
            options = NarrationRequest.model_validate({
                **snapshot["request"], "script": None, "scenes": scenes,
                "chunk_lines": 1, "auto_align": True,
            })
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        # Use the exact saved profile, not a possibly changed named preset.
        return await self.submit_job(options, profile, revision=(job_id, scene_id))

    async def submit(self, request: NarrationRequest) -> dict:
        profile = await self.get_profile(request.voice_profile)
        return await self.submit_job(request, profile)

    async def submit_job(self, request: NarrationRequest, profile: VoiceProfile,
                         revision: tuple[str, str] | None = None) -> dict:
        if self.closing:
            raise HTTPException(503, "Narration service is stopping")
        if len(self.tasks) >= MAX_ACTIVE_JOBS:
            raise HTTPException(429, "Narration queue is full")
        lines = request.chunk_lines or profile.chunk_lines
        try:
            groups = plan_narration(request, profile, lines)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        planned = [scene.metadata() for group in groups for scene in group]
        job_id = uuid.uuid4().hex
        directory = self.root / "jobs" / job_id
        directory.mkdir(mode=0o700, parents=True)
        state = dict(job_id=job_id, project_name=request.project_name, status="queued",
                     phase="queued", created_at=time.time(), total_groups=len(groups),
                     completed_groups=0, generated_chunks=0, total_scenes=len(planned),
                     aligned_chunks=0, attempts=0, error=None, result_available=False,
                     status_url=f"/v1/audio/narrations/{job_id}",
                     result_url=f"/v1/audio/narrations/{job_id}/result",
                     download_url=f"/v1/audio/narrations/{job_id}/download")
        snapshot = {"request": request.model_dump(), "profile": profile.model_dump(), "plannedScenes": planned}
        if revision:
            state.update(parent_job_id=revision[0], regenerated_scene_id=revision[1])
            snapshot["revision"] = {"parentJobId": revision[0], "sceneId": revision[1]}
        write_json(directory / "request.json", snapshot)
        self.save(directory, state)
        task = asyncio.create_task(self.run(directory, state, request, profile, groups, lines, revision))
        self.tasks[job_id] = task
        task.add_done_callback(lambda done: self.finished(job_id, done))
        return dict(state)

    def finished(self, job_id: str, task: asyncio.Task) -> None:
        self.tasks.pop(job_id, None)
        if not task.cancelled():
            error = task.exception()
            if error:
                print(f"[NARRATION] job {job_id} failed to persist: {error}", flush=True)

    def checkpoint(self) -> None:
        if self.closing:
            raise Interrupted("Server is stopping")

    async def run(self, directory: Path, state: dict, options: NarrationRequest,
                  profile: VoiceProfile, groups: list[list[PlannedScene]], lines: int,
                  revision: tuple[str, str] | None = None) -> None:
        async with self.lock:
            try:
                self.checkpoint()
                self.save(directory, state, status="running", phase="generating")
                reused = {}
                if revision:
                    source = self.job_dir(revision[0])
                    manifest = json.loads((source / "narration.json").read_text(encoding="utf-8"))
                    original = PCM.read((source / "original.wav").read_bytes())
                    reused = reusable_scene_audio(original, manifest, revision[1])
                    del original
                await self.generate(directory, state, options, profile, groups, lines, reused)
            except Interrupted as exc:
                self.save(directory, state, status="interrupted", phase="done", error=str(exc))
            except Exception as exc:
                self.save(directory, state, status="failed", phase="done", error=str(exc))

    async def generate(self, directory: Path, state: dict, options: NarrationRequest,
                       profile: VoiceProfile, groups: list[list[PlannedScene]], lines: int,
                       reused: dict[str, tuple[PCM, dict, dict]] | None = None) -> None:
        base = profile.model_dump(exclude={"name", "chunk_lines"})
        base.update(max_tokens=options.max_tokens or profile.max_tokens, require_eos=True,
                    stream=False, response_format="wav", verbose=options.verbose)
        if not base["instruct"]:
            del base["instruct"]
        reused = reused or {}
        reused_ids: list[str] = []
        parts: list[PCM] = []
        chunks: list[dict] = []
        attempts: list[dict] = []
        frame_offset = 0
        total_duration = 0.0
        completed_groups = 0
        failure = None
        (directory / "chunks").mkdir()

        def record(item: dict) -> None:
            attempts.append(item)
            write_json(directory / "attempts.json", {"attempts": attempts, "chunks": chunks})
            self.save(directory, state, attempts=len(attempts), generated_chunks=len(chunks))

        async def one(planned: list[PlannedScene], group: int, fallback: bool, seed_offset: int = 0) -> None:
            nonlocal frame_offset, total_duration
            self.checkpoint()
            if len(planned) == 1 and planned[0].id in reused:
                scene = planned[0]
                pcm, aligned, source_chunk = reused[scene.id]
                if total_duration + pcm.duration > MAX_AUDIO_SECONDS:
                    raise ValueError("Job exceeds 30 minutes of audio")
                if parts and (pcm.rate, pcm.channels) != (parts[0].rate, parts[0].channels):
                    raise ValueError("Incompatible WAV formats")
                path = directory / "chunks" / f"chunk_{len(parts)+1:03}.wav"
                path.write_bytes(pcm.encode())
                chunks.append(dict(
                    request=source_chunk["request"], sceneTexts=[scene.text], sceneIds=[scene.id],
                    sceneDirections=[scene.metadata()], startFrame=frame_offset,
                    endFrame=frame_offset + pcm.frames, requestId=source_chunk.get("requestId"),
                    alignmentRequestId=source_chunk.get("alignmentRequestId"),
                    reusedFrom={"jobId": state["parent_job_id"], "sceneId": scene.id},
                ))
                parts.append(pcm)
                frame_offset += pcm.frames
                total_duration += pcm.duration
                reused_ids.append(scene.id)
                write_json(directory / "attempts.json", {"attempts": attempts, "chunks": chunks})
                self.save(directory, state, generated_chunks=len(chunks), reused_scenes=len(reused_ids))
                return
            texts = [scene.text for scene in planned]
            scene_ids = [scene.id for scene in planned]
            initial = {**base, "input": speech_text(texts), "seed": (base["seed"] + seed_offset) % 2**32}
            effective = planned[0].effective_instruct
            if effective:
                initial["instruct"] = effective
            else:
                initial.pop("instruct", None)
            for attempt in range(options.max_retries + 1):
                self.checkpoint()
                request = retry_request(initial, attempt)
                self.save(directory, state, current_group=group, current_attempt=attempt + 1, fallback=fallback)
                item = dict(group=group, fallback=fallback, attempt=attempt+1, request=request, sceneIds=scene_ids)
                try:
                    data, request_id = await self.speech(request)
                    item["requestId"] = request_id
                    pcm = PCM.read(data)
                    if pcm.duration > 300 or pcm.duration >= request["max_tokens"] / 12.5 - 0.001:
                        raise TokenLimitError("Audio reached the token or duration limit", request_id)
                    if total_duration + pcm.duration > MAX_AUDIO_SECONDS:
                        raise ValueError("Job exceeds 30 minutes of generated audio")
                    if parts and (pcm.rate, pcm.channels) != (parts[0].rate, parts[0].channels):
                        raise ValueError("Incompatible WAV formats")
                    path = directory / "chunks" / f"chunk_{len(parts)+1:03}.wav"
                    path.write_bytes(data)
                    chunks.append(dict(request=request, sceneTexts=texts, sceneIds=scene_ids,
                                       sceneDirections=[scene.metadata() for scene in planned], startFrame=frame_offset,
                                       endFrame=frame_offset+pcm.frames, requestId=request_id))
                    parts.append(pcm)
                    frame_offset += pcm.frames
                    total_duration += pcm.duration
                    record({**item, "outcome": "success", "duration": pcm.duration})
                    return
                except TokenLimitError as exc:
                    record({**item, "outcome": "limit", "requestId": exc.request_id, "error": str(exc)})
                    if attempt == options.max_retries:
                        raise
                except Exception as exc:
                    record({**item, "outcome": "error", "error": str(exc)})
                    raise

        for index, group in enumerate(groups, 1):
            try:
                try:
                    await one(group, index, False)
                except TokenLimitError:
                    if not options.max_retries or len(group) <= 1:
                        raise
                    for j, scene in enumerate(group, 1):
                        await one([scene], index, True, (options.max_retries + 1) * j)
                completed_groups += 1
                self.save(directory, state, completed_groups=completed_groups)
            except Interrupted:
                raise
            except Exception as exc:
                failure = f"Group {index}/{len(groups)}: {exc}"
                break

        pcm = PCM.join(parts) if parts else None
        if pcm:
            # Keep the successfully generated raw audio even if alignment fails.
            (directory / "original.wav").write_bytes(pcm.encode())
        scenes: list[dict] = []
        alignment_error = None
        if options.auto_align and parts:
            self.save(directory, state, phase="aligning")
            for index, (part, chunk) in enumerate(zip(parts, chunks), 1):
                self.checkpoint()
                try:
                    if "reusedFrom" in chunk:
                        aligned = [dict(reused[chunk["sceneIds"][0]][1])]
                    else:
                        words, request_id = await self.align(part.encode(), speech_text(chunk["sceneTexts"]),
                                                              options.alignment_language, options.verbose)
                        chunk["alignmentRequestId"] = request_id
                        aligned = align_scenes(chunk["sceneTexts"], words, part.duration)
                    offset = chunk["startFrame"] / part.rate
                    for scene, direction in zip(aligned, chunk["sceneDirections"], strict=True):
                        scene.update(direction)
                        for key in ("start", "end", "cutStart", "cutEnd"):
                            scene[key] += offset
                    scenes.extend(aligned)
                    self.save(directory, state, aligned_chunks=index)
                except Exception as exc:
                    alignment_error = f"Alignment chunk {index}/{len(parts)}: {exc}"
                    scenes = []  # Never publish a misleading complete subtitle track.
                    break
        self.checkpoint()
        complete = failure is None and alignment_error is None
        metadata = dict(
            job_id=state["job_id"], project_name=options.project_name, complete=complete,
            request={**base, "input": options.script if options.script is not None else "\n".join(scene.text for group in groups for scene in group)},
            voiceProfile=profile.model_dump(),
            plannedScenes=[scene.metadata() for group in groups for scene in group],
            generatedSceneIds=[scene_id for chunk in chunks for scene_id in chunk["sceneIds"]],
            language=options.alignment_language, alignmentRequested=options.auto_align,
            error=failure or alignment_error, generationError=failure, alignmentError=alignment_error,
            generation=dict(mode="scenes" if options.scenes is not None else "chunk", maxLines=lines, complete=failure is None,
                            totalChunks=len(groups), completedGroups=completed_groups,
                            retryLimit=options.max_retries, attempts=attempts, chunks=chunks),
        )
        if "parent_job_id" in state:
            metadata["revision"] = {
                "parentJobId": state["parent_job_id"], "sceneId": state["regenerated_scene_id"],
                "reusedSceneIds": reused_ids,
            }
        self.save(directory, state, phase="exporting")
        # CPU-only work does not occupy the inference broker.
        await asyncio.to_thread(write_bundle, directory, pcm, scenes, metadata,
                                trim=options.trim_silence, export_srt=options.export_srt,
                                export_segments=options.export_segments)
        status = "completed" if complete else ("partial" if parts else "failed")
        self.save(directory, state, status=status, phase="done", error=metadata["error"],
                  duration=metadata.get("duration"), result_available=True)

    async def result(self, job_id: str) -> dict:
        state = await self.status(job_id)
        directory = self.job_dir(job_id)
        if (state["status"] not in TERMINAL or not state.get("result_available")
                or not (directory / "narration.json").is_file() or not (directory / "result.zip").is_file()):
            raise HTTPException(409, detail={"message": "Result is not available", "status": state["status"]})
        result = json.loads((directory / "narration.json").read_text(encoding="utf-8"))
        result["download_url"] = state["download_url"]
        result["file_urls"] = {name: f"/v1/audio/narrations/{job_id}/files/{name}" for name in result["files"]}
        return result

    async def download(self, job_id: str) -> FileResponse:
        await self.result(job_id)
        path = self.job_dir(job_id) / "result.zip"
        if not path.is_file():
            raise HTTPException(409, "ZIP is not available")
        return FileResponse(path, media_type="application/zip", filename=f"narration-{job_id}.zip")

    async def artifact(self, job_id: str, name: str) -> FileResponse:
        result = await self.result(job_id)
        if name not in result["files"]:
            raise HTTPException(404, "Artifact not found")
        return FileResponse(self.job_dir(job_id) / name)

    async def shutdown(self) -> None:
        # Stop between inference requests; don't cancel a blocking broker
        # queue.get in an asyncio thread or tear down the broker mid-request.
        self.closing = True
        if self.tasks:
            await asyncio.gather(*list(self.tasks.values()), return_exceptions=True)
        self.closing = False
