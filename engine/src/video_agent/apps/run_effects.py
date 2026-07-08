"""Thin CLI shell: burned video + transcript context -> effected video.

Typical use after running subtitles:

    python3 -m apps.run_effects --project-dir projects/<id> --config effects.json

You can also override / inject the burned video artifact explicitly:

    python3 -m apps.run_effects burned.mp4 --project-dir projects/<id> \
        --config effects.json --out final.mp4 --ffmpeg-preset slow
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.orchestrator import PROJECT_FILE, Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.post.effects import EffectsConfig, EffectsModule


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    reg.register(EffectsModule())
    return reg


def _load_config(path: str | Path) -> EffectsConfig:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return EffectsConfig.model_validate(data)


def _load_or_create_context(project_dir: Path, burned_video: str | None) -> MediaContext:
    project_file = project_dir / PROJECT_FILE
    if project_file.exists():
        ctx = MediaContext.model_validate_json(project_file.read_text(encoding="utf-8"))
    else:
        if burned_video is None:
            raise FileNotFoundError(
                f"no {PROJECT_FILE} in {project_dir}; pass burned_video explicitly"
            )
        ctx = MediaContext(project_id=project_dir.name)

    if burned_video is not None:
        video = str(Path(burned_video).resolve())
        ctx.add_artifact(
            Artifact(type="burned_video", path=video, produced_by="run_effects")
        )
    return ctx


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        description="Apply word-triggered visual effects to a burned video."
    )
    p.add_argument("burned_video", nargs="?", help="Optional burned_video override")
    p.add_argument("--config", required=True, help="Path to an EffectsConfig JSON file")
    p.add_argument("--project-dir", default="projects/default")
    p.add_argument("--out", default=None)
    p.add_argument("--crf", type=int, default=None)
    p.add_argument("--ffmpeg-preset", default=None)
    args = p.parse_args(argv)

    cfg = _load_config(args.config)
    if args.out is not None:
        cfg.output_path = args.out
    if args.crf is not None:
        cfg.crf = args.crf
    if args.ffmpeg_preset is not None:
        cfg.ffmpeg_preset = args.ffmpeg_preset
    cfg = EffectsConfig.model_validate(cfg.model_dump())

    project_dir = Path(args.project_dir)
    ctx = _load_or_create_context(project_dir, args.burned_video)

    pipe = Pipeline(build_registry(), project_dir)
    out = pipe.run(ctx, [("effects", cfg)])

    art = out.get_artifact("effected_video")
    print(f"\neffected_video: {art.path}")
    print(
        f"   events={art.meta['event_count']} "
        f"effects={','.join(art.meta['effects_used']) or '(none)'} "
        f"crf={art.meta['crf']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

