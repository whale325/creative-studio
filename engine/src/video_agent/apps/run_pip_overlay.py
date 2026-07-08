"""CLI: render PiP overlays on a burned video artifact."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.orchestrator import PROJECT_FILE, Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.post.pip_overlay import PipOverlayConfig, PipOverlayModule


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    reg.register(PipOverlayModule())
    return reg


def _load_context(project_dir: Path) -> MediaContext:
    path = project_dir / PROJECT_FILE
    if not path.exists():
        raise FileNotFoundError(f"no {PROJECT_FILE} in {project_dir}")
    return MediaContext.model_validate_json(path.read_text(encoding="utf-8"))


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Render PiP video overlays.")
    p.add_argument("--project-dir", required=True)
    p.add_argument("--config", required=True)
    p.add_argument("--out", default=None)
    args = p.parse_args(argv)

    data = json.loads(Path(args.config).read_text(encoding="utf-8"))
    if args.out:
        data["output_path"] = args.out
    cfg = PipOverlayConfig.model_validate(data)
    project_dir = Path(args.project_dir)
    out = Pipeline(build_registry(), project_dir).run(
        _load_context(project_dir),
        [("pip_overlay", cfg)],
    )
    art = out.get_artifact("pip_video")
    print(f"\npip_video: {art.path}")
    print(f"   overlays={art.meta['overlay_count']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
