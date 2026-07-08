"""ffprobe wrapper — read geometry/duration of a media file.

Used by the subtitle module to size the Remotion composition to the source clip.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from pydantic import BaseModel

FFPROBE = os.environ.get("FFPROBE_BIN") or shutil.which("ffprobe") or "ffprobe"


class MediaProbe(BaseModel):
    width: int
    height: int
    fps: float
    duration: float  # seconds


def _parse_fps(rate: str) -> float:
    # ffprobe gives e.g. "30000/1001" or "30/1"
    if "/" in rate:
        num, den = rate.split("/", 1)
        den_f = float(den)
        return float(num) / den_f if den_f else 0.0
    return float(rate or 0.0)


def probe_media(path: str | Path) -> MediaProbe:
    path = str(path)
    if not Path(path).exists():
        raise FileNotFoundError(path)
    cmd = [
        FFPROBE, "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate:format=duration",
        "-of", "json", path,
    ]
    out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
    data = json.loads(out)
    stream = (data.get("streams") or [{}])[0]
    fmt = data.get("format") or {}
    return MediaProbe(
        width=int(stream.get("width", 0)),
        height=int(stream.get("height", 0)),
        fps=_parse_fps(stream.get("r_frame_rate", "0/1")),
        duration=float(fmt.get("duration", 0.0)),
    )
