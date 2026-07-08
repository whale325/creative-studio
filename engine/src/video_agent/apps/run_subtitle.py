"""Thin CLI shell: source video → word-level transcript → burned captions.

    python3 -m apps.run_subtitle <video> [--style highlight] [--out path.mp4]
            [--project-dir projects/<id>] [--whisper-model base]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from src.video_agent.core.config import load_env
from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.orchestrator import Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.generate.hook import HookModule
from src.video_agent.modules.generate.hook.module import HookConfig
from src.video_agent.modules.post.subtitle import SubtitleConfig, SubtitleModule


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    reg.register(HookModule())
    reg.register(SubtitleModule())
    return reg


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Burn word-level captions onto a video.")
    p.add_argument("video")
    p.add_argument("--style", default="highlight")
    p.add_argument("--out", default=None)
    p.add_argument("--project-dir", default="projects/default")
    p.add_argument("--whisper-model", default="base")
    p.add_argument("--words-per-page", type=int, default=4)
    p.add_argument("--highlight-color", default="#22D3EE")
    p.add_argument("--language", default=None)
    p.add_argument("--no-hook", action="store_true", help="skip top FOV hook generation")
    args = p.parse_args(argv)

    load_env()  # pull config/.env (ANTHROPIC_API_KEY) into the environment

    video = str(Path(args.video).resolve())
    ctx = MediaContext(project_id=Path(args.project_dir).name, source_video=video)
    cfg = SubtitleConfig(
        style=args.style,
        output_path=args.out,
        whisper_model=args.whisper_model,
        words_per_page=args.words_per_page,
        highlight_color=args.highlight_color,
        language=args.language,
    )

    steps = []
    if not args.no_hook:
        steps.append(("hook", HookConfig(whisper_model=args.whisper_model, language=args.language)))
    steps.append(("subtitle", cfg))

    pipe = Pipeline(build_registry(), args.project_dir)
    out = pipe.run(ctx, steps)

    art = out.get_artifact("burned_video")
    print(f"\n✅ burned_video: {art.path}")
    print(f"   words={art.meta['word_count']} style={art.meta['style']} "
          f"fps={art.meta['fps']} frames={art.meta['duration_frames']}")
    if out.hook and out.hook.text:
        print(f"   FOV hook: {out.hook.text!r} [{out.hook.hook_type}]")
    print(f"   transcript: {out.transcript.text!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
