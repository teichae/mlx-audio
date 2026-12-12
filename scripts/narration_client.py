#!/usr/bin/env python3
"""Submit a local narration job and download its ZIP (stdlib-only CLI)."""

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path


TERMINAL = {"completed", "partial", "failed", "interrupted"}


def request(url, body=None, timeout=30):
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"} if data else {})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.load(response)


def job_payload(args):
    """Build a legacy/scene request, or forward a complete JSON request as-is."""
    if args.request_file is not None:
        if any(value is not None for value in (
            args.profile, args.project_name, args.chunk_lines, args.max_tokens,
            args.max_retries, args.alignment_language, args.no_align, args.no_trim,
            args.verbose,
        )):
            raise ValueError("--request-file contains all job options; do not combine it with generation flags")
        body = json.loads(args.request_file.read_text(encoding="utf-8"))
        if not isinstance(body, dict):
            raise ValueError("--request-file requires a JSON object")
        return body
    body = {
        "project_name": args.project_name or "narration",
        "voice_profile": args.profile or "gaming-sohee",
        "chunk_lines": args.chunk_lines,
        "max_tokens": args.max_tokens,
        "max_retries": args.max_retries if args.max_retries is not None else 2,
        "auto_align": not args.no_align,
        "alignment_language": args.alignment_language or "korean",
        "trim_silence": not args.no_trim,
        "export_srt": not args.no_align,
        "export_segments": not args.no_align,
        "verbose": bool(args.verbose),
    }
    if args.script_file is not None:
        body["script"] = args.script_file.read_text(encoding="utf-8")
    else:
        scenes = json.loads(args.scenes_file.read_text(encoding="utf-8"))
        if not isinstance(scenes, list):
            raise ValueError("--scenes-file requires a JSON array; use --request-file for a full JSON request")
        body["scenes"] = scenes
    return body


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--script-file", type=Path, help="UTF-8 one-scene-per-line script")
    group.add_argument("--scenes-file", type=Path, help="JSON array of scene objects")
    group.add_argument("--request-file", type=Path, help="Complete narration JSON request (no generation flag overrides)")
    group.add_argument("--job-id", help="Resume polling/downloading an existing job")
    parser.add_argument("--profile", help="Voice profile (default: gaming-sohee)")
    parser.add_argument("--project-name", help="Project name (default: narration)")
    parser.add_argument("--chunk-lines", type=int, help="Override profile chunk size")
    parser.add_argument("--max-tokens", type=int, help="Override profile token limit")
    parser.add_argument("--max-retries", type=int, help="Retry count (default: 2)")
    parser.add_argument("--alignment-language", help="Alignment language (default: korean)")
    parser.add_argument("--no-align", action="store_true", default=None)
    parser.add_argument("--no-trim", action="store_true", default=None)
    parser.add_argument("--verbose", action="store_true", default=None)
    parser.add_argument("--output", type=Path, required=True, help="Destination ZIP")
    parser.add_argument("--wait-seconds", type=int, default=3600)
    args = parser.parse_args()
    base = args.base_url.rstrip("/")
    if args.output.exists():
        parser.error("Output file already exists; choose a new path")
    try:
        if args.job_id is None:
            job = request(base + "/v1/audio/narrations", job_payload(args))
            job_id = job["job_id"]
        else:
            job_id = args.job_id
        print(f"job_id={job_id}", flush=True)
        url = base + "/v1/audio/narrations/" + job_id
        deadline = time.monotonic() + args.wait_seconds
        previous = None
        while True:
            state = request(url)
            progress = (state["status"], state["phase"], state["completed_groups"],
                        state["total_groups"], state["attempts"], state["aligned_chunks"])
            if progress != previous:
                print(f"{progress[0]} / {progress[1]}: {progress[2]}/{progress[3]} groups, "
                      f"{progress[4]} attempts, {progress[5]} aligned", flush=True)
                previous = progress
            if state["status"] in TERMINAL:
                break
            if time.monotonic() >= deadline:
                raise TimeoutError(f"Polling timed out. Resume with --job-id {job_id}; server job continues.")
            time.sleep(2)
        if state["status"] not in {"completed", "partial"} or not state.get("result_available"):
            print(json.dumps(state, ensure_ascii=False), file=sys.stderr)
            return 1
        result = request(url + "/result")
        args.output.parent.mkdir(parents=True, exist_ok=True)
        temp = args.output.with_suffix(args.output.suffix + ".part")
        with urllib.request.urlopen(url + "/download", timeout=120) as response, temp.open("wb") as output:
            while block := response.read(1024 * 1024):
                output.write(block)
        temp.replace(args.output)
        print(json.dumps({"job_id": job_id, "status": state["status"], "complete": result["complete"],
                          "duration": result.get("duration"), "zip": str(args.output.resolve()),
                          "files": result["files"], "error": result.get("error")}, ensure_ascii=False), flush=True)
        # A partial ZIP is useful for recovery, but never signal full success.
        return 0 if result["complete"] and state["status"] == "completed" else 2
    except urllib.error.HTTPError as exc:
        print(f"HTTP {exc.code}: {exc.read().decode('utf-8', errors='replace')}", file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError) as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
