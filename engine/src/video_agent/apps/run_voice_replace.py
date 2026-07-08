"""CLI: compile transcript word replacements into a voice-clone plan."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from src.video_agent.config.env import load_dotenv
from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.orchestrator import PROJECT_FILE, Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.post.voice_replace import VoiceReplaceConfig, VoiceReplaceModule


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    reg.register(VoiceReplaceModule())
    return reg


def _load_context(project_dir: Path) -> MediaContext:
    path = project_dir / PROJECT_FILE
    if not path.exists():
        raise FileNotFoundError(f"no {PROJECT_FILE} in {project_dir}; run a transcript step first")
    return MediaContext.model_validate_json(path.read_text(encoding="utf-8"))


def main(argv: list[str] | None = None) -> int:
    load_dotenv()
    p = argparse.ArgumentParser(
        description="Build a timed word-replacement / voice-clone plan."
    )
    p.add_argument("--config", required=True, help="Path to VoiceReplaceConfig JSON")
    p.add_argument("--project-dir", default="projects/default")
    p.add_argument("--out", default=None)
    args = p.parse_args(argv)

    data = json.loads(Path(args.config).read_text(encoding="utf-8"))
    if args.out:
        data["output_plan_path"] = args.out
    cfg = VoiceReplaceConfig.model_validate(data)

    project_dir = Path(args.project_dir)
    ctx = _load_context(project_dir)
    out = Pipeline(build_registry(), project_dir).run(ctx, [("voice_replace", cfg)])

    art = out.get_artifact("voice_replacement_plan")
    print(f"\nvoice_replacement_plan: {art.path}")
    print(
        f"   replacements={art.meta['replacement_count']} "
        f"synthesized={art.meta['synthesized']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
