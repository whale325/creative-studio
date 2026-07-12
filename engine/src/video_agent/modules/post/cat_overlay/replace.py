"""Replace the tail of a video with a CTA landing-page clip."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from src.video_agent.core.media.probe import MediaProbe, probe_media

FFMPEG = os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = os.environ.get("FFPROBE_BIN") or shutil.which("ffprobe") or "ffprobe"


def _command_available(cmd: str) -> bool:
    return Path(cmd).exists() if "/" in cmd else shutil.which(cmd) is not None


def _has_audio(path: str | Path) -> bool:
    out = subprocess.run(
        [
            FFPROBE,
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "json",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    data = json.loads(out or "{}")
    return bool(data.get("streams"))


def _fit_video_filter(label: str, probe: MediaProbe) -> str:
    fps = round(probe.fps) or 30
    return (
        f"{label}scale={probe.width}:{probe.height}:"
        "force_original_aspect_ratio=decrease,"
        f"pad={probe.width}:{probe.height}:(ow-iw)/2:(oh-ih)/2,"
        f"fps={fps},setsar=1"
    )


class FfmpegCatReplaceRenderer:
    """Append a complete landing clip after the transcript trigger point."""

    def available(self) -> list[str]:
        issues: list[str] = []
        if not _command_available(FFMPEG):
            issues.append("ffmpeg not found on PATH")
        if not _command_available(FFPROBE):
            issues.append("ffprobe not found on PATH")
        return issues

    def replace_after(
        self,
        video_path: str | Path,
        landing_path: str | Path,
        cut_seconds: float,
        output_path: str | Path,
        *,
        crf: int = 18,
    ) -> str:
        video_path = Path(video_path)
        landing_path = Path(landing_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        source_probe = probe_media(video_path)
        landing_probe = probe_media(landing_path)
        cut_seconds = max(0.0, min(float(cut_seconds), source_probe.duration))

        source_audio = _has_audio(video_path)
        landing_audio = _has_audio(landing_path)

        cmd: list[str] = [FFMPEG, "-y", "-i", str(video_path), "-i", str(landing_path)]
        null_source_idx: int | None = None
        null_landing_idx: int | None = None
        if not source_audio:
            null_source_idx = len(cmd)  # placeholder; real ffmpeg input index below
            cmd.extend([
                "-f",
                "lavfi",
                "-t",
                f"{max(0.05, cut_seconds):.3f}",
                "-i",
                "anullsrc=channel_layout=stereo:sample_rate=48000",
            ])
        if not landing_audio:
            null_landing_idx = len(cmd)
            cmd.extend([
                "-f",
                "lavfi",
                "-t",
                f"{max(0.05, landing_probe.duration):.3f}",
                "-i",
                "anullsrc=channel_layout=stereo:sample_rate=48000",
            ])

        # Convert command-list placeholders to ffmpeg input indexes. The first
        # two inputs are always source and landing; optional null audio inputs
        # are appended in that order.
        next_extra_idx = 2
        if null_source_idx is not None:
            null_source_idx = next_extra_idx
            next_extra_idx += 1
        if null_landing_idx is not None:
            null_landing_idx = next_extra_idx

        source_audio_label = "[0:a]" if source_audio else f"[{null_source_idx}:a]"
        landing_audio_label = "[1:a]" if landing_audio else f"[{null_landing_idx}:a]"

        filters = [
            f"{_fit_video_filter('[0:v]', source_probe)},"
            f"trim=0:{cut_seconds:.3f},setpts=PTS-STARTPTS[v0]",
            f"{source_audio_label}atrim=0:{cut_seconds:.3f},"
            "asetpts=PTS-STARTPTS,aresample=48000[a0]",
            f"{_fit_video_filter('[1:v]', source_probe)},"
            "setpts=PTS-STARTPTS[v1]",
            f"{landing_audio_label}asetpts=PTS-STARTPTS,aresample=48000[a1]",
            "[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]",
        ]

        cmd.extend(
            [
                "-filter_complex",
                ";".join(filters),
                "-map",
                "[v]",
                "-map",
                "[a]",
                "-c:v",
                "libx264",
                "-crf",
                str(crf),
                "-preset",
                "veryfast",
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
        if not output_path.exists():
            raise RuntimeError("ffmpeg did not produce CTA replacement output")
        return str(output_path)

    def append_tail(
        self,
        video_path: str | Path,
        landing_path: str | Path,
        duration_s: float,
        output_path: str | Path,
        *,
        crf: int = 18,
    ) -> str:
        video_path = Path(video_path)
        landing_path = Path(landing_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        source_probe = probe_media(video_path)
        landing_probe = probe_media(landing_path)
        landing_s = max(0.05, min(float(duration_s), landing_probe.duration))

        source_audio = _has_audio(video_path)
        landing_audio = _has_audio(landing_path)

        cmd: list[str] = [FFMPEG, "-y", "-i", str(video_path), "-i", str(landing_path)]
        null_source_idx: int | None = None
        null_landing_idx: int | None = None
        if not source_audio:
            null_source_idx = len(cmd)
            cmd.extend([
                "-f",
                "lavfi",
                "-t",
                f"{max(0.05, source_probe.duration):.3f}",
                "-i",
                "anullsrc=channel_layout=stereo:sample_rate=48000",
            ])
        if not landing_audio:
            null_landing_idx = len(cmd)
            cmd.extend([
                "-f",
                "lavfi",
                "-t",
                f"{landing_s:.3f}",
                "-i",
                "anullsrc=channel_layout=stereo:sample_rate=48000",
            ])

        next_extra_idx = 2
        if null_source_idx is not None:
            null_source_idx = next_extra_idx
            next_extra_idx += 1
        if null_landing_idx is not None:
            null_landing_idx = next_extra_idx

        source_audio_label = "[0:a]" if source_audio else f"[{null_source_idx}:a]"
        landing_audio_label = "[1:a]" if landing_audio else f"[{null_landing_idx}:a]"

        filters = [
            f"{_fit_video_filter('[0:v]', source_probe)},setpts=PTS-STARTPTS[v0]",
            f"{source_audio_label}asetpts=PTS-STARTPTS,aresample=48000[a0]",
            f"{_fit_video_filter('[1:v]', source_probe)},"
            f"trim=0:{landing_s:.3f},setpts=PTS-STARTPTS[v1]",
            f"{landing_audio_label}atrim=0:{landing_s:.3f},"
            "asetpts=PTS-STARTPTS,aresample=48000[a1]",
            "[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]",
        ]

        cmd.extend(
            [
                "-filter_complex",
                ";".join(filters),
                "-map",
                "[v]",
                "-map",
                "[a]",
                "-c:v",
                "libx264",
                "-crf",
                str(crf),
                "-preset",
                "veryfast",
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
        if not output_path.exists():
            raise RuntimeError("ffmpeg did not produce CTA append output")
        return str(output_path)

    def replace_last_video_only(
        self,
        video_path: str | Path,
        landing_path: str | Path,
        duration_s: float,
        output_path: str | Path,
        *,
        crf: int = 18,
    ) -> str:
        video_path = Path(video_path)
        landing_path = Path(landing_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        source_probe = probe_media(video_path)
        tail_s = max(0.0, min(float(duration_s), source_probe.duration))
        keep_s = max(0.0, source_probe.duration - tail_s)
        source_audio = _has_audio(video_path)

        cmd: list[str] = [
            FFMPEG,
            "-y",
            "-i",
            str(video_path),
            "-stream_loop",
            "-1",
            "-i",
            str(landing_path),
        ]

        filters = [
            f"{_fit_video_filter('[0:v]', source_probe)},"
            f"trim=0:{keep_s:.3f},setpts=PTS-STARTPTS[v0]",
            f"{_fit_video_filter('[1:v]', source_probe)},"
            f"trim=0:{tail_s:.3f},setpts=PTS-STARTPTS[v1]",
            "[v0][v1]concat=n=2:v=1:a=0[v]",
        ]

        cmd.extend(
            [
                "-filter_complex",
                ";".join(filters),
                "-map",
                "[v]",
            ]
        )
        if source_audio:
            cmd.extend(["-map", "0:a?", "-c:a", "copy"])
        cmd.extend(
            [
                "-c:v",
                "libx264",
                "-crf",
                str(crf),
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                "-t",
                f"{source_probe.duration:.3f}",
                "-movflags",
                "+faststart",
                str(output_path),
            ]
        )
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        if not output_path.exists():
            raise RuntimeError("ffmpeg did not produce CTA tail replacement output")
        return str(output_path)
