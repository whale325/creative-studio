"""CLI: select a voice replacement tone/profile for a video project."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.orchestrator import PROJECT_FILE
from src.video_agent.modules.post.voice_replace.style import (
    VoiceStyleSelectorConfig,
    choose_voice_style,
)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Select a voice replacement style preset.")
    p.add_argument("--project-dir", required=True)
    p.add_argument("--config", default=None, help="Path to VoiceStyleSelectorConfig JSON")
    p.add_argument("--video-style", default=None)
    p.add_argument("--speaker-gender", default=None)
    p.add_argument("--preferred-tone", default=None)
    p.add_argument("--out", default=None)
    args = p.parse_args(argv)

    data = {}
    if args.config:
        data = json.loads(Path(args.config).read_text(encoding="utf-8"))
    if args.video_style:
        data["video_style"] = args.video_style
    if args.speaker_gender:
        data["speaker_gender"] = args.speaker_gender
    if args.preferred_tone:
        data["preferred_tone"] = args.preferred_tone
    cfg = VoiceStyleSelectorConfig.model_validate(data)

    project_dir = Path(args.project_dir)
    ctx = MediaContext.model_validate_json(
        (project_dir / PROJECT_FILE).read_text(encoding="utf-8")
    )
    decision = choose_voice_style(ctx.transcript, cfg)
    payload = decision.model_dump(mode="json")
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    print(json.dumps(payload, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
