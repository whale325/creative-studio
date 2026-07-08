"""CLI: apply transition animation + SFX events to a burned video."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.orchestrator import PROJECT_FILE, Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.post.transitions import TransitionConfig, TransitionModule


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    reg.register(TransitionModule())
    return reg


def _load_context(project_dir: Path) -> MediaContext:
    path = project_dir / PROJECT_FILE
    if not path.exists():
        raise FileNotFoundError(f"no {PROJECT_FILE} in {project_dir}")
    return MediaContext.model_validate_json(path.read_text(encoding="utf-8"))


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Apply transition animations and SFX.")
    p.add_argument("--config", required=True, help="Path to TransitionConfig JSON")
    p.add_argument("--project-dir", default="projects/default")
    p.add_argument("--out", default=None)
    args = p.parse_args(argv)

    data = json.loads(Path(args.config).read_text(encoding="utf-8"))
    if args.out:
        data["output_path"] = args.out
    cfg = TransitionConfig.model_validate(data)
    out = Pipeline(build_registry(), Path(args.project_dir)).run(
        _load_context(Path(args.project_dir)),
        [("transitions", cfg)],
    )

    art = out.get_artifact("transitioned_video")
    print(f"\ntransitioned_video: {art.path}")
    print(
        f"   events={art.meta['event_count']} "
        f"transitions={','.join(art.meta['transitions_used'])} "
        f"sfx={','.join(art.meta['sfx_used']) or '(none)'}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

