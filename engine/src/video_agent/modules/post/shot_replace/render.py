"""FFmpeg shot-replace renderer — full-screen swap of selected time windows.

每个素材缩放铺满主视频尺寸(cover + crop),用 setpts 延时到 start 出现,然后链式
overlay 到主视频,只在 between(t,start,end) 区间显示。素材用 -stream_loop -1
循环以覆盖比区间短的素材(图片同理 loop 成静帧)。主视频音轨原样保留,素材不 map 音频。
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

from src.video_agent.core.media.probe import probe_media
from src.video_agent.modules.post.shot_replace.config import ReplacementShot

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"


class FfmpegShotReplaceRenderer:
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

        replacements: list[ReplacementShot] = list(cfg.replacements)
        probe = probe_media(base_video)
        width, height = probe.width, probe.height

        cmd = [FFMPEG, "-y", "-i", str(base_video)]
        # each asset is an extra input, looped so it always covers its window
        for rep in replacements:
            cmd.extend(["-stream_loop", "-1", "-i", str(rep.asset_path)])

        filters: list[str] = []
        for i, rep in enumerate(replacements):
            # input index is i+1 (0 is the base video)
            filters.append(
                f"[{i + 1}:v]scale={width}:{height}:force_original_aspect_ratio=increase,"
                f"crop={width}:{height},setsar=1,"
                f"setpts=PTS-STARTPTS+{rep.start:.3f}/TB[ov{i}]"
            )
        # chain overlays: [base][ov0]->[t0]; [t0][ov1]->[t1]; ...
        prev = "0:v"
        for i, rep in enumerate(replacements):
            out_label = "v" if i == len(replacements) - 1 else f"t{i}"
            filters.append(
                f"[{prev}][ov{i}]overlay=enable='between(t,{rep.start:.3f},{rep.end:.3f})':"
                f"eof_action=pass[{out_label}]"
            )
            prev = out_label

        cmd.extend(["-filter_complex", ";".join(filters), "-map", "[v]"])

        keep_audio = bool(cfg.keep_main_audio)
        if keep_audio:
            cmd.extend(["-map", "0:a?"])

        cmd.extend([
            "-c:v", "libx264", "-crf", str(cfg.crf), "-preset", "veryfast",
            "-pix_fmt", "yuv420p",
        ])
        if keep_audio:
            cmd.extend(["-c:a", "aac"])
        cmd.extend(["-movflags", "+faststart", str(output_path)])

        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
