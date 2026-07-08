"""CLI: generate a CAT talk-track script artifact."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.orchestrator import Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.generate.cat import CatScriptConfig, CatScriptModule


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    reg.register(CatScriptModule())
    return reg


def _load_config(path: str | None, args) -> CatScriptConfig:
    data = {}
    if path:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    if args.topic:
        data["topic"] = args.topic
    if args.product:
        data["product"] = args.product
    if args.audience:
        data["audience"] = args.audience
    if args.goal:
        data["goal"] = args.goal
    if args.out:
        data["output_path"] = args.out
    return CatScriptConfig.model_validate(data)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Generate a CAT conversion script.")
    p.add_argument("--config", default=None, help="Path to CatScriptConfig JSON")
    p.add_argument("--topic", default=None)
    p.add_argument("--product", default=None)
    p.add_argument("--audience", default=None)
    p.add_argument("--goal", default=None)
    p.add_argument("--out", default=None)
    p.add_argument("--project-dir", default="projects/default")
    args = p.parse_args(argv)

    cfg = _load_config(args.config, args)
    project_dir = Path(args.project_dir)
    ctx = MediaContext(project_id=project_dir.name)
    out = Pipeline(build_registry(), project_dir).run(ctx, [("cat_script", cfg)])

    art = out.get_artifact("cat_script")
    print(f"\ncat_script: {art.path}")
    print(f"   title={art.meta['title']} sections={art.meta['section_count']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

