"""Narration audio processing, independent of MLX model loading.

The PCM and timestamp rules mirror the TTS Studio browser implementation.
Only the existing inference broker is responsible for running models.
"""

from __future__ import annotations

import io
import json
import math
import re
import unicodedata
import wave
import zipfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np


def split_script(script: str) -> list[str]:
    lines = [line.strip() for line in script.split("\n") if line.strip()]
    if len(lines) > 1:
        return lines
    return [line.strip() for line in re.split(r"(?<=[.!?。！？])\s+", script.strip()) if line.strip()]


def speech_text(scenes: list[str]) -> str:
    return " ".join(" ".join(scenes).split())


def normalized(text: str) -> str:
    return "".join(c for c in text if c == "'" or unicodedata.category(c)[0] in "LN")


def round_frame(seconds: float, rate: int) -> int:
    # JavaScript Math.round for nonnegative PCM offsets.
    return math.floor(seconds * rate + 0.5)


@dataclass(frozen=True)
class PCM:
    rate: int
    channels: int
    data: bytes

    @property
    def block_align(self) -> int:
        return self.channels * 2

    @property
    def frames(self) -> int:
        return len(self.data) // self.block_align

    @property
    def duration(self) -> float:
        return self.frames / self.rate

    @classmethod
    def read(cls, data: bytes) -> PCM:
        with wave.open(io.BytesIO(data), "rb") as wav:
            if wav.getsampwidth() != 2 or wav.getcomptype() != "NONE":
                raise ValueError("Narration requires uncompressed PCM16 WAV")
            audio = cls(wav.getframerate(), wav.getnchannels(), wav.readframes(wav.getnframes()))
            if not audio.data or audio.frames != wav.getnframes() or len(audio.data) % audio.block_align:
                raise ValueError("Empty or truncated WAV")
            return audio

    def encode(self) -> bytes:
        out = io.BytesIO()
        with wave.open(out, "wb") as wav:
            wav.setnchannels(self.channels)
            wav.setsampwidth(2)
            wav.setframerate(self.rate)
            wav.writeframes(self.data)
        return out.getvalue()

    def frame(self, seconds: float) -> int:
        return min(self.frames, max(0, round_frame(seconds, self.rate)))

    def slice(self, start: float, end: float) -> PCM:
        begin, finish = self.frame(start), self.frame(end)
        if finish <= begin:
            raise ValueError("Empty audio segment")
        return PCM(self.rate, self.channels, self.data[begin*self.block_align:finish*self.block_align])

    @classmethod
    def join(cls, parts: list[PCM]) -> PCM:
        if not parts:
            raise ValueError("No audio to merge")
        first = parts[0]
        if any(p.rate != first.rate or p.channels != first.channels for p in parts):
            raise ValueError("Incompatible PCM formats")
        return cls(first.rate, first.channels, b"".join(p.data for p in parts))


def align_scenes(texts: list[str], words: list[dict], duration: float) -> list[dict]:
    if not texts or not words or not math.isfinite(duration) or duration <= 0:
        raise ValueError("Empty alignment or invalid audio duration")
    cursor = 0
    previous_end = 0.0
    scenes = []
    for index, text in enumerate(texts, 1):
        expected = normalized(text)
        if not expected:
            raise ValueError(f"Scene {index} has no letters or numbers")
        actual = ""
        first = None
        last = None
        while len(actual) < len(expected) and cursor < len(words):
            word = words[cursor]
            cursor += 1
            token = normalized(word["text"])
            start, end = float(word["start_time"]), float(word["end_time"])
            if (not token or not math.isfinite(start) or not math.isfinite(end)
                    or start < previous_end - 0.001 or end < start or start < 0
                    or end > duration + 0.1):
                raise ValueError("Invalid aligned word timestamps")
            actual += token
            if not expected.startswith(actual):
                raise ValueError("Script and alignment tokens do not match")
            if first is None:
                first = start
            last = end
            previous_end = end
        if actual != expected or first is None or last is None:
            raise ValueError(f"Scene {index} could not be fully aligned")
        start, end = min(duration, first), min(duration, last)
        if end <= start:
            raise ValueError(f"Scene {index} has zero duration: {text[:80]}")
        scenes.append(dict(text=text, start=start, end=end, cutStart=start, cutEnd=end))
    if cursor != len(words):
        raise ValueError("Unmatched aligned words")
    scenes[0]["cutStart"] = 0.0
    for previous, following in zip(scenes, scenes[1:]):
        boundary = (previous["end"] + following["start"]) / 2
        previous["cutEnd"] = following["cutStart"] = boundary
    scenes[-1]["cutEnd"] = duration
    return scenes


def reusable_scene_audio(pcm: PCM, result: dict, exclude: str) -> dict[str, tuple[PCM, dict, dict]]:
    """Recover raw (pre-trim) scene PCM and timing from a complete source job.

    Original scene speech bounds survive trimming; reconstruct the original
    chunk-local midpoint cuts. Use frame boundaries, not compressed segments.
    No inference or audio modification is performed for unchanged scenes.
    """
    ids = result["generatedSceneIds"]
    original = result["originalScenes"]
    if (not result.get("complete") or not result.get("alignmentComplete")
            or len(ids) != len(set(ids))
            or [scene.get("id") for scene in original] != ids or exclude not in ids):
        raise ValueError("Source job has no complete scene alignment")
    by_id = {scene["id"]: scene for scene in original}
    reused = {}
    cursor = 0
    ordered = []
    for chunk in result["generation"]["chunks"]:
        begin, end = chunk["startFrame"], chunk["endFrame"]
        chunk_ids = chunk["sceneIds"]
        if (not chunk_ids or begin != cursor or not begin < end <= pcm.frames):
            raise ValueError("Invalid source chunk frame ranges")
        ordered.extend(chunk_ids)
        scenes = [by_id[scene_id] for scene_id in chunk_ids]
        edges = [begin]
        for prev, following in zip(scenes, scenes[1:]):
            edges.append(pcm.frame((prev["end"] + following["start"]) / 2))
        edges.append(end)
        for i, scene in enumerate(scenes):
            first, last = edges[i:i+2]
            if not begin <= first < last <= end:
                raise ValueError("Invalid source scene frame ranges")
            start = max(0.0, scene["start"] - first / pcm.rate)
            finish = min((last - first) / pcm.rate, scene["end"] - first / pcm.rate)
            if not math.isfinite(start) or not math.isfinite(finish) or finish <= start:
                raise ValueError("Invalid source scene speech bounds")
            if scene["id"] == exclude:
                continue
            part = PCM(pcm.rate, pcm.channels, pcm.data[first*pcm.block_align:last*pcm.block_align])
            aligned = dict(scene, start=start, end=finish, cutStart=0.0, cutEnd=part.duration)
            aligned.pop("segmentFile", None)
            reused[scene["id"]] = (part, aligned, chunk)
        cursor = end
    if ordered != ids or cursor != pcm.frames:
        raise ValueError("Source scene IDs or PCM coverage do not match")
    return reused


def narration_cuts(pcm: PCM, scenes: list[dict], trim: bool) -> list[dict]:
    cuts = [dict(scene) for scene in scenes]
    if not trim or not cuts:
        return cuts
    samples = np.frombuffer(pcm.data, dtype="<i2").reshape(-1, pcm.channels)

    def quiet(start: float, end: float) -> bool:
        first, last = pcm.frame(start), pcm.frame(end)
        if last <= first:
            return False
        window = max(1, round_frame(0.02, pcm.rate))
        for index in range(first, last, window):
            segment = samples[index:min(last, index + window)].astype(np.float64)
            if np.max(np.abs(segment)) > 412 or np.sqrt(np.mean(segment * segment)) > 184:
                return False
        return True

    first = cuts[0]
    leading = max(first["cutStart"], first["start"] - 0.08)
    if leading - first["cutStart"] >= 0.12 and quiet(first["cutStart"], leading):
        first["cutStart"] = leading
    for previous, following in zip(cuts, cuts[1:]):
        left, right = previous["end"] + 0.16, following["start"] - 0.08
        if (right - left >= 0.12 and left <= previous["cutEnd"]
                and right >= following["cutStart"] and quiet(left, right)):
            previous["cutEnd"], following["cutStart"] = left, right
    last = cuts[-1]
    trailing = min(last["cutEnd"], last["end"] + 0.16)
    if last["cutEnd"] - trailing >= 0.12 and quiet(trailing, last["cutEnd"]):
        last["cutEnd"] = trailing
    return cuts


def compact_narration(pcm: PCM, cuts: list[dict]) -> tuple[PCM, list[dict], list[PCM]]:
    parts, scenes = [], []
    offset, previous_end = 0, 0
    for scene in cuts:
        begin, end = pcm.frame(scene["cutStart"]), pcm.frame(scene["cutEnd"])
        if end <= begin or begin < previous_end:
            raise ValueError("Empty or overlapping cut ranges")
        part = pcm.slice(scene["cutStart"], scene["cutEnd"])
        cut_start, cut_end = offset / pcm.rate, (offset + part.frames) / pcm.rate
        start = max(cut_start, cut_start + scene["start"] - begin / pcm.rate)
        finish = min(cut_end, cut_start + scene["end"] - begin / pcm.rate)
        if finish <= start:
            raise ValueError("Empty compacted speech range")
        # Preserve scene identity and direction while rebasing only timing.
        scenes.append(dict(scene, start=start, end=finish,
                           cutStart=cut_start, cutEnd=cut_end))
        parts.append(part)
        offset += part.frames
        previous_end = end
    return PCM.join(parts), scenes, parts


def make_srt(scenes: list[dict]) -> str:
    def stamp(seconds: float) -> str:
        ms = round_frame(seconds, 1000)
        return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02},{ms%1000:03}"
    return "\n".join(f"{i}\n{stamp(s['start'])} --> {stamp(s['end'])}\n{s['text']}\n"
                     for i, s in enumerate(scenes, 1))


def write_json(path: Path, data: dict) -> None:
    # Publish only complete JSON files, including when status is polled.
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    temp.replace(path)


def write_bundle(directory: Path, pcm: PCM | None, scenes: list[dict], metadata: dict,
                 *, trim: bool, export_srt: bool, export_segments: bool) -> dict:
    """Publish artifacts and ZIP. No fabricated timestamps on alignment failure."""
    files = []
    if pcm is not None:
        (directory / "original.wav").write_bytes(pcm.encode())
        files.append("original.wav")
        metadata.update(sampleRate=pcm.rate, originalDuration=pcm.duration)
        if scenes:
            cuts = narration_cuts(pcm, scenes, trim)
            compact, rebased, parts = compact_narration(pcm, cuts)
            (directory / "narration.wav").write_bytes(compact.encode())
            files.append("narration.wav")
            metadata.update(duration=compact.duration, trimSilence=trim, scenes=rebased,
                            originalScenes=cuts, alignmentComplete=True)
            if export_srt:
                (directory / "original.srt").write_text(make_srt(scenes), encoding="utf-8")
                (directory / "narration.srt").write_text(make_srt(rebased), encoding="utf-8")
                files += ["original.srt", "narration.srt"]
            if export_segments:
                (directory / "segments").mkdir(exist_ok=True)
                for index, part in enumerate(parts, 1):
                    name = f"segments/scene_{index:03}.wav"
                    (directory / name).write_bytes(part.encode())
                    files.append(name)
                    rebased[index - 1]["segmentFile"] = name
                    cuts[index - 1]["segmentFile"] = name
        else:
            # Audio-only requests or alignment failures keep raw audio.
            metadata.update(duration=pcm.duration, trimSilence=False, scenes=[],
                            originalScenes=[], alignmentComplete=False)
            if not metadata.get("alignmentRequested"):
                (directory / "narration.wav").write_bytes(pcm.encode())
                files.append("narration.wav")
    metadata["files"] = files + ["narration.json"]
    write_json(directory / "narration.json", metadata)
    temp = directory / "result.zip.tmp"
    with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
        for name in metadata["files"]:
            archive.write(directory / name, name)
    temp.replace(directory / "result.zip")
    return metadata
