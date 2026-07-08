"""Helpers for preserving source audio after visual-only Remotion renders."""

from __future__ import annotations

import shutil
import subprocess
import uuid
import os
import re
from pathlib import Path

FFMPEG = os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = os.environ.get("FFPROBE_BIN") or shutil.which("ffprobe") or "ffprobe"


def has_audio(path: str | Path) -> bool:
    try:
        out = subprocess.check_output(
            [
                FFPROBE,
                "-v",
                "error",
                "-select_streams",
                "a:0",
                "-show_entries",
                "stream=codec_type",
                "-of",
                "csv=p=0",
                str(path),
            ],
            text=True,
            timeout=10,
        ).strip()
        return out == "audio"
    except Exception:
        return False


def _duration(path: str | Path, stream_selector: str | None = None) -> float:
    cmd = [FFPROBE, "-v", "error"]
    if stream_selector:
        cmd.extend(["-select_streams", stream_selector])
        cmd.extend(["-show_entries", "stream=duration"])
    else:
        cmd.extend(["-show_entries", "format=duration"])
    cmd.extend(["-of", "default=noprint_wrappers=1:nokey=1", str(path)])
    try:
        out = subprocess.check_output(cmd, text=True, timeout=10).strip().splitlines()[0]
        return float(out)
    except Exception:
        return 0.0


def preserve_source_audio(rendered_video: str | Path, source_video: str | Path) -> None:
    """Replace Remotion-rendered audio with the source audio for visual-only edits."""
    rendered = Path(rendered_video)
    source = Path(source_video)
    if not rendered.exists() or not source.exists() or not has_audio(source):
        return

    tmp = rendered.with_name(f"{rendered.stem}.audio-{uuid.uuid4().hex}{rendered.suffix}")
    rendered_duration = _duration(rendered, "v:0") or _duration(rendered)
    source_audio_duration = _duration(source, "a:0") or _duration(source)
    trim_to_video = bool(source_audio_duration and rendered_duration and source_audio_duration > rendered_duration + 0.1)

    cmd = [
        FFMPEG,
        "-y",
        "-i",
        str(rendered),
        "-i",
        str(source),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0?",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
    ]
    if trim_to_video:
        cmd.insert(-2, "-shortest")
    cmd.append(str(tmp))
    subprocess.run(cmd, check=True, capture_output=True, text=True)
    tmp.replace(rendered)


def _mean_volume(path: str | Path) -> float | None:
    if not has_audio(path):
        return None
    cmd = [
        FFMPEG,
        "-hide_banner",
        "-i",
        str(path),
        "-af",
        "volumedetect",
        "-vn",
        "-sn",
        "-dn",
        "-f",
        "null",
        "-",
    ]
    try:
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=60)
    except Exception:
        return None
    match = re.search(r"mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", proc.stderr or proc.stdout or "")
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def _audio_bit_rate(path: str | Path) -> int | None:
    if not has_audio(path):
        return None
    cmd = [
        FFPROBE,
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=bit_rate",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(path),
    ]
    try:
        out = subprocess.check_output(cmd, text=True, timeout=10).strip().splitlines()[0]
        return int(float(out))
    except Exception:
        return None


def repair_quiet_audio(video_path: str | Path, reference_video: str | Path, *, max_gain_db: float = 18.0) -> bool:
    """Boost unexpectedly quiet rendered audio toward the source level.

    Visual renderers and SFX mixers can occasionally emit valid but very quiet
    AAC. We keep this as a final safety net instead of hard-coding one module's
    behavior, and only act when the output is clearly quieter than the source.
    """
    video = Path(video_path)
    reference = Path(reference_video)
    if not video.exists() or not reference.exists() or not has_audio(video) or not has_audio(reference):
        return False

    out_mean = _mean_volume(video)
    ref_mean = _mean_volume(reference)
    if out_mean is None or ref_mean is None:
        return False

    # Leave normal edits alone. A 4 dB gap is audible in browser playback, and
    # low-bitrate AAC from intermediate renders can sound effectively muted.
    gain = max(0.0, min(max_gain_db, ref_mean - out_mean))
    bit_rate = _audio_bit_rate(video)
    needs_bitrate_repair = bit_rate is not None and bit_rate < 64_000
    if gain < 4.0 and not needs_bitrate_repair:
        return False

    tmp = video.with_name(f"{video.stem}.gain-{uuid.uuid4().hex}{video.suffix}")
    audio_filter = "alimiter=limit=0.98" if gain <= 0 else f"volume={gain:.2f}dB,alimiter=limit=0.98"
    cmd = [
        FFMPEG,
        "-y",
        "-i",
        str(video),
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-c:v",
        "copy",
        "-af",
        audio_filter,
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(tmp),
    ]
    subprocess.run(cmd, check=True, capture_output=True, text=True)
    tmp.replace(video)
    return True
