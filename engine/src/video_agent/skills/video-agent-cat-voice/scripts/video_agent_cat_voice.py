#!/usr/bin/env python3
"""CLI helpers for the video_agent CAT landing and voice replacement skill."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

DEFAULT_PROJECT_ROOT = Path("/Users/yangmeng/Desktop/project/video_agent")


def _python_bin(project_root: Path) -> str:
    venv = project_root / ".venv" / "bin" / "python"
    return str(venv if venv.exists() else sys.executable)


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def _run(project_root: Path, args: list[str]) -> None:
    subprocess.run(args, cwd=str(project_root), check=True)


def cat_tail(args: argparse.Namespace) -> int:
    project_root = Path(args.project_root).expanduser().resolve()
    input_video = Path(args.input_video).expanduser().resolve()
    landing_video = Path(args.landing_video).expanduser().resolve()
    if not input_video.exists():
        raise FileNotFoundError(input_video)
    if not landing_video.exists():
        raise FileNotFoundError(landing_video)

    output = Path(args.output).expanduser().resolve() if args.output else (
        input_video.with_suffix("").as_posix() + ".cat_tail_video_only.mp4"
    )
    output = Path(output)

    stamp = time.strftime("%Y%m%d-%H%M%S")
    project_dir = (
        Path(args.project_dir).expanduser().resolve()
        if args.project_dir
        else project_root / "projects" / f"skill_cat_tail_{input_video.stem}_{stamp}"
    )
    project = {
        "project_id": project_dir.name,
        "source_video": str(input_video),
        "audio": None,
        "transcript": None,
        "timeline": [],
        "artifacts": [
            {
                "type": "burned_video",
                "path": str(input_video),
                "produced_by": "skill_cat_tail",
                "meta": {},
            }
        ],
        "metadata": {},
    }
    config = {
        "tail_replace": {
            "asset_path": str(landing_video),
            "duration_s": args.duration,
        },
        "output_path": str(output),
        "crf": args.crf,
    }
    project_file = project_dir / "project.json"
    config_file = project_dir / "cat_tail_video_only.json"
    _write_json(project_file, project)
    _write_json(config_file, config)

    _run(
        project_root,
        [
            _python_bin(project_root),
            "-m",
            "apps.run_cat_overlay",
            "--project-dir",
            str(project_dir),
            "--config",
            str(config_file),
        ],
    )
    print(f"cat_video: {output}")
    return 0


def voice_replace(args: argparse.Namespace) -> int:
    project_root = Path(args.project_root).expanduser().resolve()
    project_dir = Path(args.project_dir).expanduser().resolve()
    if not (project_dir / "project.json").exists():
        raise FileNotFoundError(f"missing project.json in {project_dir}")
    if not args.provider_url:
        raise ValueError("--provider-url is required for voice cloning")

    output_plan = (
        Path(args.output_plan).expanduser().resolve()
        if args.output_plan
        else project_dir / "voice_replacement_plan.json"
    )
    output_audio_dir = (
        Path(args.output_audio_dir).expanduser().resolve()
        if args.output_audio_dir
        else project_dir / "voice_replace_audio"
    )
    output_video = (
        Path(args.output_video).expanduser().resolve()
        if args.output_video
        else None
    )

    config = {
        "replacements": [
            {
                "source": args.source,
                "target": args.target,
                "case_sensitive": args.case_sensitive,
                "whole_word": not args.partial_word,
            }
        ],
        "reference_audio": args.reference_audio,
        "synthesize": True,
        "splice": True,
        "output_plan_path": str(output_plan),
        "output_audio_dir": str(output_audio_dir),
        "output_video_path": str(output_video) if output_video else None,
        "provider": "http",
        "provider_url": args.provider_url,
        "provider_api_key": args.provider_api_key,
        "language": args.language,
        "audio_mix_mode": args.audio_mix_mode,
        "separate_audio": args.separate_audio,
        "duck_volume": args.duck_volume,
        "mute_padding_ms": args.mute_padding_ms,
        "pre_mute_padding_ms": args.pre_mute_padding_ms,
        "post_mute_padding_ms": args.post_mute_padding_ms,
        "duck_start_offset_ms": args.duck_start_offset_ms,
        "duck_start_offset_mode": args.duck_start_offset_mode,
        "duck_sentence_pause_threshold_s": args.duck_sentence_pause_threshold_s,
        "fit_to_window": args.fit_to_window,
        "replacement_window_padding_ms": args.replacement_window_padding_ms,
        "min_replacement_window_ms": args.min_replacement_window_ms,
    }
    config_file = project_dir / "voice_replace_skill.json"
    _write_json(config_file, config)

    _run(
        project_root,
        [
            _python_bin(project_root),
            "-m",
            "apps.run_voice_replace",
            "--project-dir",
            str(project_dir),
            "--config",
            str(config_file),
        ],
    )
    if output_video:
        print(f"voice_replaced_video: {output_video}")
    return 0


def run_both(args: argparse.Namespace) -> int:
    project_dir = Path(args.project_dir).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()
    intermediate = (
        Path(args.intermediate_video).expanduser().resolve()
        if args.intermediate_video
        else output.with_name(f"{output.stem}.voice_intermediate.mp4")
    )

    voice_args = argparse.Namespace(
        project_root=args.project_root,
        project_dir=str(project_dir),
        source=args.source,
        target=args.target,
        provider_url=args.provider_url,
        provider_api_key=args.provider_api_key,
        reference_audio=args.reference_audio,
        language=args.language,
        audio_mix_mode=args.audio_mix_mode,
        separate_audio=args.separate_audio,
        output_plan=args.output_plan,
        output_audio_dir=args.output_audio_dir,
        output_video=str(intermediate),
        duck_volume=args.duck_volume,
        mute_padding_ms=args.mute_padding_ms,
        pre_mute_padding_ms=args.pre_mute_padding_ms,
        post_mute_padding_ms=args.post_mute_padding_ms,
        duck_start_offset_ms=args.duck_start_offset_ms,
        duck_start_offset_mode=args.duck_start_offset_mode,
        duck_sentence_pause_threshold_s=args.duck_sentence_pause_threshold_s,
        fit_to_window=args.fit_to_window,
        replacement_window_padding_ms=args.replacement_window_padding_ms,
        min_replacement_window_ms=args.min_replacement_window_ms,
        case_sensitive=args.case_sensitive,
        partial_word=args.partial_word,
    )
    voice_replace(voice_args)

    cat_args = argparse.Namespace(
        project_root=args.project_root,
        input_video=str(intermediate),
        landing_video=args.landing_video,
        duration=args.tail_duration,
        output=str(output),
        project_dir=args.cat_project_dir,
        crf=args.crf,
    )
    cat_tail(cat_args)
    print(f"final_video: {output}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Run video_agent CAT landing-page and voice replacement actions."
    )
    parser.add_argument("--project-root", default=str(DEFAULT_PROJECT_ROOT))
    sub = parser.add_subparsers(dest="command", required=True)

    cat = sub.add_parser("cat-tail", help="Replace final seconds of video picture only.")
    cat.add_argument("--input-video", required=True)
    cat.add_argument("--landing-video", required=True)
    cat.add_argument("--duration", type=float, default=3.0)
    cat.add_argument("--output", default=None)
    cat.add_argument("--project-dir", default=None)
    cat.add_argument("--crf", type=int, default=18)
    cat.set_defaults(func=cat_tail)

    voice = sub.add_parser("voice-replace", help="Clone-replace words and splice audio.")
    voice.add_argument("--project-dir", required=True)
    voice.add_argument("--source", required=True)
    voice.add_argument("--target", required=True)
    voice.add_argument("--provider-url", required=True)
    voice.add_argument("--provider-api-key", default=None)
    voice.add_argument("--reference-audio", default=None)
    voice.add_argument("--language", default="en")
    voice.add_argument("--output-plan", default=None)
    voice.add_argument("--output-audio-dir", default=None)
    voice.add_argument("--output-video", default=None)
    voice.add_argument("--duck-volume", type=float, default=0.02)
    voice.add_argument("--audio-mix-mode", choices=["original", "stems"], default="stems")
    voice.add_argument("--separate-audio", action=argparse.BooleanOptionalAction, default=True)
    voice.add_argument("--mute-padding-ms", type=int, default=0)
    voice.add_argument("--pre-mute-padding-ms", type=int, default=0)
    voice.add_argument("--post-mute-padding-ms", type=int, default=40)
    voice.add_argument("--duck-start-offset-ms", type=int, default=60)
    voice.add_argument("--duck-start-offset-mode", choices=["always", "auto", "never"], default="auto")
    voice.add_argument("--duck-sentence-pause-threshold-s", type=float, default=0.18)
    voice.add_argument("--fit-to-window", action=argparse.BooleanOptionalAction, default=True)
    voice.add_argument("--replacement-window-padding-ms", type=int, default=0)
    voice.add_argument("--min-replacement-window-ms", type=int, default=0)
    voice.add_argument("--case-sensitive", action="store_true")
    voice.add_argument("--partial-word", action="store_true")
    voice.set_defaults(func=voice_replace)

    both = sub.add_parser(
        "run",
        help="Run voice replacement, then CAT tail picture replacement.",
    )
    both.add_argument("--project-dir", required=True)
    both.add_argument("--source", required=True)
    both.add_argument("--target", required=True)
    both.add_argument("--provider-url", required=True)
    both.add_argument("--landing-video", required=True)
    both.add_argument("--output", required=True)
    both.add_argument("--provider-api-key", default=None)
    both.add_argument("--reference-audio", default=None)
    both.add_argument("--language", default="en")
    both.add_argument("--output-plan", default=None)
    both.add_argument("--output-audio-dir", default=None)
    both.add_argument("--intermediate-video", default=None)
    both.add_argument("--cat-project-dir", default=None)
    both.add_argument("--tail-duration", type=float, default=3.0)
    both.add_argument("--duck-volume", type=float, default=0.02)
    both.add_argument("--audio-mix-mode", choices=["original", "stems"], default="stems")
    both.add_argument("--separate-audio", action=argparse.BooleanOptionalAction, default=True)
    both.add_argument("--mute-padding-ms", type=int, default=0)
    both.add_argument("--pre-mute-padding-ms", type=int, default=0)
    both.add_argument("--post-mute-padding-ms", type=int, default=40)
    both.add_argument("--duck-start-offset-ms", type=int, default=60)
    both.add_argument("--duck-start-offset-mode", choices=["always", "auto", "never"], default="auto")
    both.add_argument("--duck-sentence-pause-threshold-s", type=float, default=0.18)
    both.add_argument("--fit-to-window", action=argparse.BooleanOptionalAction, default=True)
    both.add_argument("--replacement-window-padding-ms", type=int, default=0)
    both.add_argument("--min-replacement-window-ms", type=int, default=0)
    both.add_argument("--case-sensitive", action="store_true")
    both.add_argument("--partial-word", action="store_true")
    both.add_argument("--crf", type=int, default=18)
    both.set_defaults(func=run_both)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
