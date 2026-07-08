"""ffmpeg volume renderer — adjust audio level only, copy the video stream.

Video is stream-copied (`-c:v copy`) so this is lossless and fast; only the
audio is re-encoded. normalize=True swaps the linear `volume` filter for
loudnorm (EBU R128 loudness normalization)."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = shutil.which("ffprobe") or "ffprobe"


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


class FfmpegVolumeRenderer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def render(
        self,
        base_video: str | Path,
        cfg,
        output_path: str | Path,
    ) -> str:
        base_video = Path(base_video)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        if not _has_audio(base_video):
            raise ValueError("no audio stream to adjust volume")

        af = "loudnorm" if cfg.normalize else f"volume={cfg.volume}"

        cmd = [
            FFMPEG, "-y", "-i", str(base_video),
            "-c:v", "copy",
            "-af", af,
            "-c:a", "aac",
            "-movflags", "+faststart",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
