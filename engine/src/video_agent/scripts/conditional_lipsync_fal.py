"""Optionally patch a spoken replacement segment with FAL lip sync.

The final audio track is always preserved from the input video. FAL only
supplies a corrected video segment, which avoids losing words or music when the
remote output has imperfect audio.
"""

from __future__ import annotations

import json
import os
import subprocess
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class LipSyncSegment:
    start: float
    end: float
    source: str


@dataclass(frozen=True)
class LipSyncResult:
    output_path: Path
    ran: bool
    reason: str | None
    meta: dict[str, Any]


def _duration(path: str | Path) -> float:
    return float(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ]
        )
        .decode()
        .strip()
    )


def _run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True)


def _extract_clip(input_video: Path, output: Path, start: float, duration: float) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    _run(
        [
            "ffmpeg",
            "-y",
            "-ss",
            f"{start:.3f}",
            "-i",
            str(input_video),
            "-t",
            f"{duration:.3f}",
            "-an",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            str(output),
        ]
    )


def _extract_audio(input_video: Path, output: Path, start: float, duration: float) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    _run(
        [
            "ffmpeg",
            "-y",
            "-ss",
            f"{start:.3f}",
            "-i",
            str(input_video),
            "-t",
            f"{duration:.3f}",
            "-vn",
            "-ac",
            "2",
            "-ar",
            "48000",
            str(output),
        ]
    )


def _download(url: str, output: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=180) as response:
        output.write_bytes(response.read())


def _first_url(value: Any) -> str | None:
    if isinstance(value, str) and value.startswith(("http://", "https://")):
        return value
    if isinstance(value, dict):
        for key in ("url", "video_url", "file_url"):
            found = _first_url(value.get(key))
            if found:
                return found
        for item in value.values():
            found = _first_url(item)
            if found:
                return found
    if isinstance(value, list):
        for item in value:
            found = _first_url(item)
            if found:
                return found
    return None


def _call_fal(model: str, source_clip: Path, audio_clip: Path) -> tuple[str, dict[str, Any]]:
    import fal_client

    video_url = fal_client.upload_file(str(source_clip))
    audio_url = fal_client.upload_file(str(audio_clip))
    result = fal_client.subscribe(
        model,
        arguments={
            "video_url": video_url,
            "audio_url": audio_url,
        },
        with_logs=True,
    )
    url = _first_url(result)
    if not url:
        raise RuntimeError(f"FAL result did not include a downloadable URL: {result!r}")
    return url, {"model": model, "fal_result": result}


def _splice_video_patch(
    base_video: Path,
    synced_segment: Path,
    output_path: Path,
    start: float,
    end: float,
) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    total = _duration(base_video)
    post_duration = max(0.0, total - end)
    filter_complex = (
        f"[0:v]trim=0:{start:.3f},setpts=PTS-STARTPTS[v0];"
        "[1:v]setpts=PTS-STARTPTS[v1];"
        f"[0:v]trim={end:.3f}:{total:.3f},setpts=PTS-STARTPTS[v2];"
        "[v0][v1][v2]concat=n=3:v=1:a=0[vout]"
    )
    _run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(base_video),
            "-i",
            str(synced_segment),
            "-filter_complex",
            filter_complex,
            "-map",
            "[vout]",
            "-map",
            "0:a?",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-c:a",
            "copy",
            "-t",
            f"{total:.3f}",
            "-movflags",
            "+faststart",
            str(output_path),
        ]
    )
    if post_duration < 0:
        raise RuntimeError("Invalid lip-sync patch timing.")


def maybe_lipsync_replacement(
    *,
    input_video: Path,
    output_path: Path,
    work_dir: Path,
    segment: LipSyncSegment | None,
    person_talking: bool,
    padding_s: float = 0.45,
    model: str = "fal-ai/sync-lipsync/v2/pro",
) -> LipSyncResult:
    if segment is None:
        return LipSyncResult(input_video, False, "no_replacement_segment", {})
    if not person_talking:
        return LipSyncResult(input_video, False, "replacement_not_talking_head", {})
    if not os.environ.get("FAL_KEY"):
        return LipSyncResult(
            input_video,
            False,
            "FAL_KEY_missing",
            {
                "model": model,
                "start": segment.start,
                "end": segment.end,
                "source": segment.source,
            },
        )

    total = _duration(input_video)
    start = max(0.0, segment.start - padding_s)
    end = min(total, segment.end + padding_s)
    duration = end - start
    source_clip = work_dir / "source-000.mp4"
    audio_clip = work_dir / "audio-000.wav"
    synced_clip = work_dir / "synced-000.mp4"
    response_path = work_dir / "fal-response.json"

    _extract_clip(input_video, source_clip, start, duration)
    _extract_audio(input_video, audio_clip, start, duration)
    synced_url, meta = _call_fal(model, source_clip, audio_clip)
    _download(synced_url, synced_clip)
    response_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    _splice_video_patch(input_video, synced_clip, output_path, start, end)
    return LipSyncResult(
        output_path,
        True,
        None,
        {
            "model": model,
            "start": start,
            "end": end,
            "source": segment.source,
            "audio_preserved_from": str(input_video),
            "fal_response_path": str(response_path),
        },
    )
