"""ffmpeg color-grading renderer — applies an `eq` filter (+ optional preset
color balance) per frame, re-encoded with libx264. Audio is copied untouched."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from src.video_agent.modules.post.color.config import ColorConfig

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = shutil.which("ffprobe") or "ffprobe"

# Each preset overrides the eq params it lists (preset wins over user values for
# those keys) and may append extra deterministic filters (e.g. colorbalance for
# warm/cool tints). brightness is never touched by a preset — it stays user-set.
_PRESETS: dict[str, dict] = {
    "none": {"eq": {}, "extra": []},
    "warm": {"eq": {"saturation": 1.1}, "extra": ["colorbalance=rm=0.10:gm=0.02:bm=-0.08"]},
    "cool": {"eq": {"saturation": 1.05}, "extra": ["colorbalance=rm=-0.08:gm=0.0:bm=0.10"]},
    "vivid": {"eq": {"saturation": 1.4, "contrast": 1.15}, "extra": []},
    "bw": {"eq": {"saturation": 0.0}, "extra": []},
    "cinematic": {"eq": {"contrast": 1.1, "saturation": 1.08}, "extra": ["colorbalance=rm=0.06:bm=-0.04"]},
}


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


def _build_vf(cfg: ColorConfig) -> str:
    preset = _PRESETS.get(cfg.preset, _PRESETS["none"])
    overrides = preset["eq"]
    brightness = cfg.brightness
    contrast = overrides.get("contrast", cfg.contrast)
    saturation = overrides.get("saturation", cfg.saturation)
    gamma = overrides.get("gamma", cfg.gamma)
    eq = f"eq=brightness={brightness}:contrast={contrast}:saturation={saturation}:gamma={gamma}"
    return ",".join([eq, *preset["extra"]])


class FfmpegColorRenderer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def render(
        self,
        base_video: str | Path,
        cfg: ColorConfig,
        output_path: str | Path,
    ) -> str:
        base_video = Path(base_video)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        has_audio = _has_audio(base_video)

        cmd = [
            FFMPEG, "-y", "-i", str(base_video),
            "-vf", _build_vf(cfg),
            "-c:v", "libx264", "-crf", str(cfg.crf), "-preset", "veryfast", "-pix_fmt", "yuv420p",
            *(["-c:a", "copy"] if has_audio else []),
            "-movflags", "+faststart",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
