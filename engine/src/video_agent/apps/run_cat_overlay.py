"""CLI: render fixed image/video CTA assets when transcript keywords fire."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.orchestrator import PROJECT_FILE, Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.post.cat_overlay import CatOverlayConfig, CtaOverlayModule


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    reg.register(CtaOverlayModule())
    return reg


def _load_context(project_dir: Path) -> MediaContext:
    path = project_dir / PROJECT_FILE
    if not path.exists():
        raise FileNotFoundError(
            f"no {PROJECT_FILE} in {project_dir}; run subtitle/transcript first"
        )
    return MediaContext.model_validate_json(path.read_text(encoding="utf-8"))


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        description="Render CTA image/video overlays from transcript keywords."
    )
    p.add_argument("--config", required=True, help="Path to CtaOverlayConfig JSON")
    p.add_argument("--project-dir", default="projects/default")
    p.add_argument("--out", default=None)
    args = p.parse_args(argv)

    data = json.loads(Path(args.config).read_text(encoding="utf-8"))
    if args.out:
        data["output_path"] = args.out
    cfg = CatOverlayConfig.model_validate(data)

    project_dir = Path(args.project_dir)
    out = Pipeline(build_registry(), project_dir).run(
        _load_context(project_dir),
        [("cta_overlay", cfg)],
    )

    art = out.get_artifact("cat_video")
    print(f"\ncta_video: {art.path}")
    print(
        f"   events={art.meta['event_count']} "
        f"keywords={','.join(art.meta['keywords']) or '(none)'}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
