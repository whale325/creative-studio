"""Programmatic transition SFX mixer.

The default sounds are generated with ffmpeg filters instead of bundled samples,
so there are no third-party audio asset license surprises. They are placeholders
good enough for automation tests and can later be replaced by licensed packs.
"""

from __future__ import annotations

import shutil
import subprocess
import os
from pathlib import Path

from src.video_agent.modules.post.transitions.timeline import TransitionEvent

FFMPEG = os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg") or "ffmpeg"


def _sfx_source(kind: str) -> tuple[str, float]:
    if kind == "ding":
        return "sine=frequency=1046:sample_rate=44100", 0.18
    if kind == "swish_swish":
        return "anoisesrc=color=pink:sample_rate=44100", 0.58
    if kind == "woosh":
        return "anoisesrc=color=brown:sample_rate=44100", 0.46
    if kind == "swish":
        return "anoisesrc=color=white:sample_rate=44100", 0.30
    if kind == "dagger":
        return "sine=frequency=2200:sample_rate=44100", 0.16
    if kind == "slash":
        return "anoisesrc=color=white:sample_rate=44100", 0.22
    return "anoisesrc=color=white:sample_rate=44100", 0.25


def _shape_filter(kind: str, volume: float, duration: float) -> str:
    vol = max(0.0, min(1.0, volume))
    if kind == "ding":
        return f"afade=t=out:st={max(0.01, duration - 0.08):.3f}:d=0.08,volume={vol:.3f}"
    if kind == "dagger":
        return f"afade=t=out:st={max(0.01, duration - 0.06):.3f}:d=0.06,volume={vol:.3f}"
    return (
        f"highpass=f=600,lowpass=f=7000,"
        f"afade=t=in:st=0:d=0.04,"
        f"afade=t=out:st={max(0.01, duration - 0.10):.3f}:d=0.10,"
        f"volume={vol:.3f}"
    )


class FfmpegTransitionSfxMixer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def mix(
        self,
        video_path: str | Path,
        events: list[TransitionEvent],
        output_path: str | Path,
    ) -> str:
        sfx_events = [e for e in events if e.sfx]
        if not sfx_events:
            return str(video_path)

        video_path = Path(video_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        cmd: list[str] = [FFMPEG, "-y", "-i", str(video_path)]
        for event in sfx_events:
            source, duration = _sfx_source(event.sfx)
            cmd.extend(["-f", "lavfi", "-t", f"{duration:.3f}", "-i", source])

        filters: list[str] = []
        mix_inputs = ["[0:a]"]
        for i, event in enumerate(sfx_events, start=1):
            _, duration = _sfx_source(event.sfx)
            delay = max(0, event.start_ms)
            label = f"sfx{i}"
            filters.append(
                f"[{i}:a]{_shape_filter(event.sfx, event.sfx_volume, duration)},"
                f"adelay={delay}|{delay}[{label}]"
            )
            mix_inputs.append(f"[{label}]")
        filters.append(
            "".join(mix_inputs)
            + f"amix=inputs={len(mix_inputs)}:duration=first:normalize=0[aout]"
        )

        cmd.extend([
            "-filter_complex", ";".join(filters),
            "-map", "0:v",
            "-map", "[aout]",
            "-c:v", "copy",
            "-c:a", "aac",
            "-b:a", "128k",
            "-ar", "48000",
            str(output_path),
        ])
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        if not output_path.exists():
            raise RuntimeError("ffmpeg did not produce transition-audio output")
        return str(output_path)
