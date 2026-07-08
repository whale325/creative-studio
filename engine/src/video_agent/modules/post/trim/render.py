"""ffmpeg trim+concat renderer — extract keep-segments and concat, re-encoded
so arbitrary cut points are frame-accurate."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from src.video_agent.core.media.probe import probe_media
from src.video_agent.modules.post.trim.config import KeepSegment

FFMPEG = os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = os.environ.get("FFPROBE_BIN") or shutil.which("ffprobe") or "ffprobe"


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


class FfmpegTrimRenderer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def render(
        self,
        base_video: str | Path,
        segments: list[KeepSegment],
        output_path: str | Path,
        *,
        crf: int = 18,
    ) -> str:
        base_video = Path(base_video)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        duration = probe_media(base_video).duration
        has_audio = _has_audio(base_video)

        parts: list[str] = []
        labels: list[str] = []
        for i, seg in enumerate(segments):
            start = max(0.0, seg.start)
            end = seg.end if seg.end is not None else duration
            end = min(end, duration)
            if end <= start:
                continue
            parts.append(f"[0:v]trim=start={start:.3f}:end={end:.3f},setpts=PTS-STARTPTS[v{i}]")
            if has_audio:
                parts.append(f"[0:a]atrim=start={start:.3f}:end={end:.3f},asetpts=PTS-STARTPTS[a{i}]")
            labels.append(i)
        if not labels:
            raise ValueError("no valid keep segments after clamping to video duration")

        if has_audio:
            concat_in = "".join(f"[v{i}][a{i}]" for i in labels)
            parts.append(f"{concat_in}concat=n={len(labels)}:v=1:a=1[v][a]")
            maps = ["-map", "[v]", "-map", "[a]"]
        else:
            concat_in = "".join(f"[v{i}]" for i in labels)
            parts.append(f"{concat_in}concat=n={len(labels)}:v=1:a=0[v]")
            maps = ["-map", "[v]"]

        cmd = [
            FFMPEG, "-y", "-i", str(base_video),
            "-filter_complex", ";".join(parts),
            *maps,
            "-c:v", "libx264", "-crf", str(crf), "-preset", "veryfast", "-pix_fmt", "yuv420p",
            *(["-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2"] if has_audio else []),
            "-movflags", "+faststart",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
