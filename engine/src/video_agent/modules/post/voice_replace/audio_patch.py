"""Patch synthesized replacement audio into a source video with ffmpeg."""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

from src.video_agent.modules.post.voice_replace.plan import ReplacementSegment, VoiceReplacementPlan

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = shutil.which("ffprobe") or "ffprobe"


def _probe_duration(path: str | Path) -> float:
    out = subprocess.run(
        [
            FFPROBE, "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    return float(out or 0)


def _atempo_chain(speed: float) -> str:
    speed = max(0.01, speed)
    factors: list[float] = []
    while speed > 2.0:
        factors.append(2.0)
        speed /= 2.0
    while speed < 0.5:
        factors.append(0.5)
        speed /= 0.5
    factors.append(speed)
    return ",".join(f"atempo={f:.6f}" for f in factors)


def _replacement_window(
    start: float,
    end: float,
    *,
    padding_ms: int,
    min_window_ms: int,
) -> tuple[float, float]:
    padded_start = max(0.0, start - padding_ms / 1000)
    padded_end = end + padding_ms / 1000
    min_window = min_window_ms / 1000
    if min_window > 0 and padded_end - padded_start < min_window:
        center = start + (end - start) / 2
        padded_start = max(0.0, center - min_window / 2)
        padded_end = padded_start + min_window
    return padded_start, padded_end


def _speech_units(text: str) -> int:
    text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text)
    tokens = re.findall(r"[A-Za-z]+|\d+", text)
    if not tokens:
        return 1
    total = 0
    for token in tokens:
        if token.isdigit():
            total += len(token)
            continue
        total += max(1, len(re.findall(r"[aeiouyAEIOUY]+", token)))
    return max(1, total)


def _replacement_audio_window(
    segment: ReplacementSegment,
    *,
    padding_ms: int,
    min_window_ms: int,
    timing_mode: str,
) -> tuple[float, float]:
    start, end = _replacement_window(
        segment.start,
        segment.end,
        padding_ms=padding_ms,
        min_window_ms=min_window_ms,
    )
    if timing_mode != "source_speech_rate":
        return start, end

    source_units = _speech_units(segment.source)
    target_units = _speech_units(segment.target)
    duration = max(0.05, end - start) * target_units / source_units
    return start, start + max(0.05, duration)


class FfmpegAudioPatcher:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        return []

    def patch(
        self,
        video_path: str | Path,
        plan: VoiceReplacementPlan,
        output_path: str | Path,
        *,
        mute_padding_ms: int = 0,
        pre_mute_padding_ms: int | None = None,
        post_mute_padding_ms: int | None = None,
        duck_start_offset_ms: int = 0,
        fit_to_window: bool = True,
        replacement_timing_mode: str = "source_speech_rate",
        replacement_window_padding_ms: int = 0,
        min_replacement_window_ms: int = 0,
        duck_volume: float = 0.0,
        replacement_gain: float = 1.0,
        video_timewarp: bool = False,
        vocal_stem_path: str | Path | None = None,
        background_stem_path: str | Path | None = None,
    ) -> str:
        segments = [s for s in plan.replacements if s.audio_path]
        if not segments:
            raise RuntimeError("no synthesized replacement audio to splice")

        video_path = Path(video_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        use_stems = bool(vocal_stem_path and background_stem_path)
        if video_timewarp and len(segments) == 1:
            stretched = self._patch_with_video_timewarp(
                video_path,
                segments[0],
                output_path,
                duck_volume=duck_volume,
                replacement_gain=replacement_gain,
                vocal_stem_path=vocal_stem_path,
                background_stem_path=background_stem_path,
            )
            if stretched:
                return stretched

        inputs: list[str] = [FFMPEG, "-y", "-i", str(video_path)]
        replacement_input_start = 1
        if use_stems:
            inputs.extend(["-i", str(vocal_stem_path), "-i", str(background_stem_path)])
            replacement_input_start = 3
        for segment in segments:
            inputs.extend(["-i", str(segment.audio_path)])

        current_audio = "[1:a]" if use_stems else "[0:a]"
        volume_filters: list[str] = []
        effective_pre_mute_ms = (
            mute_padding_ms if pre_mute_padding_ms is None else pre_mute_padding_ms
        )
        effective_post_mute_ms = (
            mute_padding_ms if post_mute_padding_ms is None else post_mute_padding_ms
        )
        for i, segment in enumerate(segments):
            original_start, original_end = _replacement_window(
                segment.start,
                segment.end,
                padding_ms=replacement_window_padding_ms,
                min_window_ms=min_replacement_window_ms,
            )
            replacement_start, replacement_end = _replacement_audio_window(
                segment,
                padding_ms=replacement_window_padding_ms,
                min_window_ms=min_replacement_window_ms,
                timing_mode=replacement_timing_mode,
            )
            start = max(
                0.0,
                min(original_start, replacement_start) - effective_pre_mute_ms / 1000,
            )
            segment_duck_start_offset_ms = (
                duck_start_offset_ms
                if segment.duck_start_offset_ms is None
                else segment.duck_start_offset_ms
            )
            start += segment_duck_start_offset_ms / 1000
            end = max(original_end, replacement_end) + effective_post_mute_ms / 1000
            if start >= end:
                start = max(0.0, end - 0.05)
            out_label = f"a{i}"
            volume_filters.append(
                f"{current_audio}volume=enable='between(t,{start:.3f},{end:.3f})':"
                f"volume={duck_volume:.3f}[{out_label}]"
            )
            current_audio = f"[{out_label}]"

        filters = volume_filters
        mix_inputs = ["[2:a]", current_audio] if use_stems else [current_audio]
        for input_idx, segment in enumerate(segments, start=replacement_input_start):
            window_start, window_end = _replacement_audio_window(
                segment,
                padding_ms=replacement_window_padding_ms,
                min_window_ms=min_replacement_window_ms,
                timing_mode=replacement_timing_mode,
            )
            delay_ms = max(0, round(window_start * 1000))
            label = f"rep{input_idx}"
            window = max(0.05, window_end - window_start)
            if fit_to_window:
                audio_duration = max(0.05, _probe_duration(segment.audio_path))
                speed = audio_duration / window
                filters.append(
                    f"[{input_idx}:a]{_atempo_chain(speed)},"
                    f"volume={replacement_gain:.3f},"
                    f"apad=whole_dur={window:.3f},"
                    f"atrim=0:{window:.3f},asetpts=PTS-STARTPTS,"
                    f"adelay={delay_ms}|{delay_ms}[{label}]"
                )
            else:
                filters.append(
                    f"[{input_idx}:a]volume={replacement_gain:.3f},"
                    f"adelay={delay_ms}|{delay_ms}[{label}]"
                )
            mix_inputs.append(f"[{label}]")
        filters.append(
            "".join(mix_inputs)
            + f"amix=inputs={len(mix_inputs)}:duration=first:normalize=0[aout]"
        )

        cmd = [
            *inputs,
            "-filter_complex", ";".join(filters),
            "-map", "0:v",
            "-map", "[aout]",
            "-c:v", "copy",
            "-c:a", "aac",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        if not output_path.exists():
            raise RuntimeError("ffmpeg did not produce patched video")
        return str(output_path)

    def _patch_with_video_timewarp(
        self,
        video_path: Path,
        segment: ReplacementSegment,
        output_path: Path,
        *,
        duck_volume: float,
        replacement_gain: float,
        vocal_stem_path: str | Path | None,
        background_stem_path: str | Path | None,
    ) -> str | None:
        original_duration = max(0.05, segment.end - segment.start)
        replacement_duration = max(0.05, _probe_duration(segment.audio_path))
        if replacement_duration <= original_duration + 0.01:
            return None

        total_duration = _probe_duration(video_path)
        use_stems = bool(vocal_stem_path and background_stem_path)
        inputs: list[str] = [FFMPEG, "-y", "-i", str(video_path)]
        replacement_input = 1
        if use_stems:
            inputs.extend(["-i", str(vocal_stem_path), "-i", str(background_stem_path)])
            replacement_input = 3
        inputs.extend(["-i", str(segment.audio_path)])

        start = max(0.0, segment.start)
        end = min(total_duration, segment.end)
        post_end = max(end, total_duration)
        ratio = replacement_duration / original_duration
        audio_speed = original_duration / replacement_duration
        filters: list[str] = [
            f"[0:v]trim=0:{start:.3f},setpts=PTS-STARTPTS[v0]",
            (
                f"[0:v]trim={start:.3f}:{end:.3f},setpts=(PTS-STARTPTS)*{ratio:.6f}"
                "[v1]"
            ),
            f"[0:v]trim={end:.3f}:{post_end:.3f},setpts=PTS-STARTPTS[v2]",
            "[v0][v1][v2]concat=n=3:v=1:a=0[vout]",
        ]

        if use_stems:
            filters.extend(
                self._timewarp_audio_source(
                    "[1:a]",
                    "voc",
                    start,
                    end,
                    post_end,
                    replacement_duration,
                    audio_speed,
                    segment_volume=duck_volume,
                )
            )
            filters.extend(
                self._timewarp_audio_source(
                    "[2:a]",
                    "bg",
                    start,
                    end,
                    post_end,
                    replacement_duration,
                    audio_speed,
                )
            )
            base_inputs = "[vocout][bgout]"
            filters.append(f"{base_inputs}amix=inputs=2:duration=first:normalize=0[base]")
        else:
            filters.extend(
                self._timewarp_audio_source(
                    "[0:a]",
                    "base",
                    start,
                    end,
                    post_end,
                    replacement_duration,
                    audio_speed,
                    segment_volume=duck_volume,
                )
            )
            filters.append("[baseout]anull[base]")

        delay_ms = max(0, round(start * 1000))
        filters.append(
            f"[{replacement_input}:a]volume={replacement_gain:.3f},"
            f"apad=whole_dur={replacement_duration:.3f},"
            f"atrim=0:{replacement_duration:.3f},asetpts=PTS-STARTPTS,"
            f"adelay={delay_ms}|{delay_ms}[rep]"
        )
        filters.append("[base][rep]amix=inputs=2:duration=first:normalize=0[aout]")

        cmd = [
            *inputs,
            "-filter_complex", ";".join(filters),
            "-map", "[vout]",
            "-map", "[aout]",
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "18",
            "-c:a", "aac",
            "-movflags", "+faststart",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        if not output_path.exists():
            raise RuntimeError("ffmpeg did not produce patched video")
        return str(output_path)

    @staticmethod
    def _timewarp_audio_source(
        source: str,
        prefix: str,
        start: float,
        end: float,
        total_duration: float,
        replacement_duration: float,
        audio_speed: float,
        *,
        segment_volume: float | None = None,
    ) -> list[str]:
        segment_filters = [
            f"{source}atrim=0:{start:.3f},asetpts=PTS-STARTPTS[{prefix}0]",
            f"{source}atrim={start:.3f}:{end:.3f},asetpts=PTS-STARTPTS,"
            f"{_atempo_chain(audio_speed)},"
            f"apad=whole_dur={replacement_duration:.3f},"
            f"atrim=0:{replacement_duration:.3f},asetpts=PTS-STARTPTS"
            + (
                f",volume={segment_volume:.3f}"
                if segment_volume is not None
                else ""
            )
            + f"[{prefix}1]",
            f"{source}atrim={end:.3f}:{total_duration:.3f},asetpts=PTS-STARTPTS[{prefix}2]",
            f"[{prefix}0][{prefix}1][{prefix}2]concat=n=3:v=0:a=1[{prefix}out]",
        ]
        return segment_filters
