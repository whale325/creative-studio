"""ffmpeg stabilize renderer.

Two-pass libvidstab when available (vidstabdetect → vidstabtransform + unsharp),
otherwise a single-pass ``deshake`` fallback. Both encode paths re-encode with
libx264 and copy the audio stream through untouched.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

from src.video_agent.modules.post.stabilize.config import StabilizeConfig

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"

# Encode flags shared by the vidstab transform pass and the deshake fallback.
_ENCODE = ("-preset", "veryfast", "-pix_fmt", "yuv420p")


class FfmpegStabilizeRenderer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def _has_vidstab(self) -> bool:
        """True if this ffmpeg build exposes the libvidstab filters."""
        try:
            out = subprocess.run(
                [FFMPEG, "-hide_banner", "-filters"],
                capture_output=True, text=True, check=False,
            ).stdout
            return "vidstabdetect" in out
        except Exception:
            return False

    def render(
        self,
        base_video: str | Path,
        cfg: StabilizeConfig,
        output_path: str | Path,
    ) -> str:
        base_video = Path(base_video)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        if self._has_vidstab():
            return self._render_vidstab(base_video, cfg, output_path)
        return self._render_deshake(base_video, cfg, output_path)

    def _render_vidstab(
        self, base_video: Path, cfg: StabilizeConfig, output_path: Path
    ) -> str:
        trf = output_path.parent / f"{output_path.stem}.transforms.trf"
        try:
            detect_cmd = [
                FFMPEG, "-y", "-i", str(base_video),
                "-vf", f"vidstabdetect=shakiness={cfg.shakiness}:result={trf}",
                "-f", "null", "-",
            ]
            subprocess.run(detect_cmd, capture_output=True, text=True, check=True)

            transform = (
                f"vidstabtransform=smoothing={cfg.smoothing}:zoom={cfg.zoom}:input={trf}"
                ",unsharp=5:5:0.8:3:3:0.4"
            )
            transform_cmd = [
                FFMPEG, "-y", "-i", str(base_video),
                "-vf", transform,
                "-c:v", "libx264", "-crf", str(cfg.crf), *_ENCODE,
                "-c:a", "copy",
                "-movflags", "+faststart",
                str(output_path),
            ]
            subprocess.run(transform_cmd, capture_output=True, text=True, check=True)
            return str(output_path)
        finally:
            try:
                trf.unlink()
            except OSError:
                pass

    def _render_deshake(
        self, base_video: Path, cfg: StabilizeConfig, output_path: Path
    ) -> str:
        cmd = [
            FFMPEG, "-y", "-i", str(base_video),
            "-vf", "deshake",
            "-c:v", "libx264", "-crf", str(cfg.crf), *_ENCODE,
            "-c:a", "copy",
            "-movflags", "+faststart",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
