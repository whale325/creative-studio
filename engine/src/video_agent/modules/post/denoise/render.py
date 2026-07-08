"""ffmpeg denoise renderer.

Video noise reduction via ``hqdn3d`` (spatial + temporal), audio via ``afftdn``
(FFT noise reduction). Filter strengths are linearly mapped from ``strength``.
Whichever streams aren't denoised are stream-copied (fast, lossless); a denoised
stream is re-encoded (libx264 for video, aac for audio).
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from src.video_agent.modules.post.denoise.config import DenoiseConfig

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = shutil.which("ffprobe") or "ffprobe"

# Encode flags shared with the video re-encode path.
_ENCODE = ("-preset", "veryfast", "-pix_fmt", "yuv420p")


def _has_audio(path: Path) -> bool:
    try:
        out = subprocess.run(
            [FFPROBE, "-v", "error", "-select_streams", "a:0",
             "-show_entries", "stream=index", "-of", "json", str(path)],
            capture_output=True, text=True, check=True,
        ).stdout
        return bool((json.loads(out).get("streams") or []))
    except Exception:
        return False


class FfmpegDenoiseRenderer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def render(
        self,
        base_video: str | Path,
        cfg: DenoiseConfig,
        output_path: str | Path,
    ) -> str:
        base_video = Path(base_video)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        has_audio = _has_audio(base_video)

        want_video = cfg.target in ("video", "both")
        want_audio = cfg.target in ("audio", "both") and has_audio

        # strength 0..1 → hqdn3d luma_spatial:chroma_spatial:luma_tmp:chroma_tmp.
        ls = cfg.strength * 8.0
        cs = cfg.strength * 6.0
        lt = cfg.strength * 8.0
        ct = cfg.strength * 6.0
        # strength 0..1 → afftdn noise reduction ~6..40 dB.
        nr = 6.0 + cfg.strength * 34.0

        filters: list[str] = []
        if want_video:
            filters += ["-vf", f"hqdn3d={ls:.1f}:{cs:.1f}:{lt:.1f}:{ct:.1f}"]
        if want_audio:
            filters += ["-af", f"afftdn=nr={nr:.1f}"]

        if want_video:
            vcodec = ["-c:v", "libx264", "-crf", str(cfg.crf), *_ENCODE]
        else:
            vcodec = ["-c:v", "copy"]

        if has_audio:
            acodec = ["-c:a", "aac"] if want_audio else ["-c:a", "copy"]
        else:
            acodec = []

        cmd = [
            FFMPEG, "-y", "-i", str(base_video),
            *filters,
            *vcodec,
            *acodec,
            "-movflags", "+faststart",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
