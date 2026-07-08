"""Extract a mono 16 kHz WAV from any media file for ASR."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"


def extract_audio(media_path: str | Path, out_wav: str | Path) -> str:
    media_path, out_wav = str(media_path), str(out_wav)
    if not Path(media_path).exists():
        raise FileNotFoundError(media_path)
    cmd = [
        FFMPEG, "-y", "-i", media_path,
        "-vn", "-ac", "1", "-ar", "16000",
        "-c:a", "pcm_s16le", out_wav,
    ]
    subprocess.run(cmd, capture_output=True, text=True, check=True)
    return out_wav
