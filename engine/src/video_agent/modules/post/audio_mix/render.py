"""FFmpeg audio mixer for local SFX and BGM."""

from __future__ import annotations

import shutil
import subprocess
import os
from dataclasses import dataclass
from pathlib import Path

from src.video_agent.core.media.probe import probe_media
from src.video_agent.modules.post.audio_mix.config import AudioCue, BgmTrack

FFMPEG = os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg") or "ffmpeg"


@dataclass(frozen=True)
class ResolvedCue:
    cue: AudioCue
    path: Path


@dataclass(frozen=True)
class ResolvedBgm:
    track: BgmTrack
    path: Path


class FfmpegAudioMixer:
    def available(self) -> list[str]:
        if os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg") is not None:
            return []
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def mix(
        self,
        input_video: str | Path,
        output_path: str | Path,
        *,
        sfx: list[ResolvedCue],
        bgm: ResolvedBgm | None,
        original_volume: float = 1.0,
    ) -> str:
        if not sfx and bgm is None and original_volume == 1.0:
            return str(input_video)

        input_video = Path(input_video)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        probe = probe_media(input_video)

        cmd = [FFMPEG, "-y", "-i", str(input_video)]
        input_index = 1
        cue_indexes: list[tuple[int, ResolvedCue]] = []
        for cue in sfx:
            cmd.extend(["-i", str(cue.path)])
            cue_indexes.append((input_index, cue))
            input_index += 1

        bgm_index: int | None = None
        if bgm is not None:
            if bgm.track.loop:
                cmd.extend(["-stream_loop", "-1"])
            cmd.extend(["-i", str(bgm.path)])
            bgm_index = input_index

        filters: list[str] = [f"[0:a]aresample=48000,aformat=channel_layouts=stereo,volume={original_volume:.3f}[base]"]
        mix_labels: list[str] = []
        base_label = "[base]"
        needs_duck_split = bgm is not None and bgm.track.duck_against_original
        if needs_duck_split:
            filters.append("[base]asplit=2[base_mix][base_sc]")
            base_label = "[base_mix]"
        mix_labels.append(base_label)

        for i, (idx, resolved) in enumerate(cue_indexes):
            cue = resolved.cue
            delay = round(cue.at * 1000)
            duration_filter = f"atrim=0:{cue.duration:.3f}," if cue.duration else ""
            label = f"sfx{i}"
            filters.append(
                f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,{duration_filter}asetpts=PTS-STARTPTS,"
                f"volume={cue.volume:.3f},adelay={delay}|{delay}[{label}]"
            )
            mix_labels.append(f"[{label}]")

        if bgm is not None and bgm_index is not None:
            track = bgm.track
            bgm_end = track.end if track.end is not None else probe.duration
            bgm_duration = max(0.05, min(probe.duration, bgm_end) - track.start)
            delay = round(track.start * 1000)
            fade_out_start = max(0.0, bgm_duration - track.fade_out)
            filters.append(
                f"[{bgm_index}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{bgm_duration:.3f},asetpts=PTS-STARTPTS,"
                f"volume={track.volume:.3f},"
                f"afade=t=in:st=0:d={track.fade_in:.3f},"
                f"afade=t=out:st={fade_out_start:.3f}:d={track.fade_out:.3f},"
                f"adelay={delay}|{delay}[bgm_raw]"
            )
            if track.duck_against_original:
                filters.append(
                    "[bgm_raw][base_sc]sidechaincompress=threshold=0.055:"
                    "ratio=5:attack=30:release=350[bgm]"
                )
            else:
                filters.append("[bgm_raw]anull[bgm]")
            mix_labels.append("[bgm]")

        filters.append(
            "".join(mix_labels)
            + f"amix=inputs={len(mix_labels)}:duration=first:normalize=0[aout]"
        )
        cmd.extend(
            [
                "-filter_complex",
                ";".join(filters),
                "-map",
                "0:v",
                "-map",
                "[aout]",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                str(output_path),
            ]
        )
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return str(output_path)
