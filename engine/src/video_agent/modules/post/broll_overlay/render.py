"""FFmpeg B-roll renderer."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

from src.video_agent.core.media.probe import probe_media
from src.video_agent.modules.post.broll_overlay.config import BrollSpec

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def _xy(position: str, margin: int) -> tuple[str, str]:
    if position == "top_left":
        return str(margin), str(margin)
    if position == "top_right":
        return f"main_w-overlay_w-{margin}", str(margin)
    if position == "bottom_left":
        return str(margin), f"main_h-overlay_h-{margin}"
    if position == "bottom_right":
        return f"main_w-overlay_w-{margin}", f"main_h-overlay_h-{margin}"
    return "(main_w-overlay_w)/2", "(main_h-overlay_h)/2"


def _visual_filter(width: int, height: int, spec: BrollSpec) -> str:
    duration = spec.end - spec.start
    if spec.mode == "pip":
        pip_width = max(2, round(width * spec.width_ratio))
        return (
            f"[1:v]scale={pip_width}:-2,setsar=1,"
            f"trim=0:{duration:.3f},setpts=PTS-STARTPTS+{spec.start:.3f}/TB,"
            f"format=yuva420p,colorchannelmixer=aa={spec.opacity:.3f}[br]"
        )
    if spec.fit == "contain":
        return (
            f"[1:v]scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,"
            f"trim=0:{duration:.3f},setpts=PTS-STARTPTS+{spec.start:.3f}/TB,"
            f"format=yuva420p,colorchannelmixer=aa={spec.opacity:.3f}[br]"
        )
    return (
        f"[1:v]scale={width}:{height}:force_original_aspect_ratio=increase,"
        f"crop={width}:{height},setsar=1,"
        f"trim=0:{duration:.3f},setpts=PTS-STARTPTS+{spec.start:.3f}/TB,"
        f"format=yuva420p,colorchannelmixer=aa={spec.opacity:.3f}[br]"
    )


class FfmpegBrollRenderer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def render(
        self,
        base_video: str | Path,
        spec: BrollSpec,
        output_path: str | Path,
        *,
        crf: int = 18,
    ) -> str:
        base_video = Path(base_video)
        asset = Path(spec.asset_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        probe = probe_media(base_video)
        duration = spec.end - spec.start

        cmd = [FFMPEG, "-y", "-i", str(base_video)]
        if asset.suffix.lower() in IMAGE_EXTS:
            cmd.extend(["-loop", "1", "-t", f"{duration:.3f}", "-i", str(asset)])
        else:
            cmd.extend(["-stream_loop", "-1", "-i", str(asset)])

        x, y = _xy(spec.position, spec.margin)
        if spec.mode == "full_screen":
            x, y = "0", "0"
        filters = [
            _visual_filter(probe.width, probe.height, spec),
            f"[0:v][br]overlay={x}:{y}:eof_action=pass[v]",
        ]
        audio_map = ["-map", "0:a?"]
        if spec.volume > 0 and asset.suffix.lower() not in IMAGE_EXTS:
            delay = round(spec.start * 1000)
            filters.extend(
                [
                    f"[1:a]aresample=48000,atrim=0:{duration:.3f},asetpts=PTS-STARTPTS,"
                    f"volume={spec.volume:.3f},adelay={delay}|{delay}[ba]",
                    "[0:a][ba]amix=inputs=2:duration=first:normalize=0[a]",
                ]
            )
            audio_map = ["-map", "[a]"]

        cmd.extend(
            [
                "-filter_complex",
                ";".join(filters),
                "-map",
                "[v]",
                *audio_map,
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                str(crf),
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
                str(output_path),
            ]
        )
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
