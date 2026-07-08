"""Commercial-friendly audio stem separation helpers.

Demucs is MIT licensed. This wrapper keeps it optional: projects can provide
precomputed stems, or install Demucs and let the module create them on demand.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path


class StemPaths:
    def __init__(self, vocals: str, background: str) -> None:
        self.vocals = vocals
        self.background = background


class DemucsStemSeparator:
    def _command(self) -> list[str] | None:
        binary = shutil.which("demucs")
        if binary:
            return [binary]
        try:
            import demucs  # noqa: F401
        except Exception:
            return None
        return [sys.executable, "-m", "demucs"]

    def available(self) -> list[str]:
        if self._command() is None:
            return ["demucs not found on PATH; install demucs or provide stem paths"]
        return []

    def separate(
        self,
        media_path: str | Path,
        output_dir: str | Path,
        *,
        model: str = "htdemucs",
    ) -> StemPaths:
        output_dir = Path(output_dir)
        output_dir.mkdir(parents=True, exist_ok=True)
        base_cmd = self._command()
        if base_cmd is None:
            raise RuntimeError("demucs not found on PATH or current Python environment")
        cmd = [
            *base_cmd,
            "--two-stems",
            "vocals",
            "-n",
            model,
            "-o",
            str(output_dir),
            str(media_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)

        vocals = sorted(output_dir.glob(f"{model}/**/vocals.wav"))
        background = sorted(output_dir.glob(f"{model}/**/no_vocals.wav"))
        if not vocals or not background:
            raise RuntimeError("demucs did not produce vocals/no_vocals stems")
        return StemPaths(str(vocals[-1]), str(background[-1]))


def get_stem_separator():
    """Pick a stem separator by env (no local demucs/torch needed when fal chosen).

    ``VIDEO_AGENT_SEPARATOR=fal``    → fal.ai demucs API (light: only ffmpeg + FAL_KEY).
    ``=local`` / ``=demucs``         → local demucs CLI/module.
    unset (auto)                     → local demucs if installed, else fal when
                                       FAL_KEY is present.
    """
    provider = (os.environ.get("VIDEO_AGENT_SEPARATOR") or "").strip().lower()
    if provider == "fal":
        from src.video_agent.modules.post.voice_replace.fal_separation import FalStemSeparator
        return FalStemSeparator()
    if provider in ("local", "demucs"):
        return DemucsStemSeparator()
    local = DemucsStemSeparator()
    if not local.available():  # demucs reachable on PATH / in env
        return local
    if os.environ.get("FAL_KEY"):
        from src.video_agent.modules.post.voice_replace.fal_separation import FalStemSeparator
        return FalStemSeparator()
    return local  # raises a clear error when actually used
