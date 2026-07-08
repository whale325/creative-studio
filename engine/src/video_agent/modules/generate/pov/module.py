"""POV text generation module."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.generate.pov.config import PovGenerateConfig
from src.video_agent.modules.generate.pov.script import build_pov_plan


class PovGenerateModule(ModuleBase):
    name = "pov_generate"
    requires: list[str] = []
    produces = ["pov_plan"]

    def __init__(self, generator=None) -> None:
        self._generator = generator

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["PovGenerateConfig is required"]
        if not isinstance(cfg, PovGenerateConfig):
            return ["cfg must be PovGenerateConfig"]
        return []

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or PovGenerateConfig()
        plan = (
            self._generator.generate(ctx.transcript, cfg)
            if self._generator is not None
            else build_pov_plan(ctx.transcript, cfg)
        )
        out = Path(cfg.output_path or f"projects/{ctx.project_id}/pov_plan.json")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(plan.model_dump_json(indent=2), encoding="utf-8")
        ctx.add_artifact(
            Artifact(
                type="pov_plan",
                path=str(out),
                produced_by=self.name,
                meta={
                    "style": plan.style,
                    "language": plan.language,
                    "pov_count": len(plan.povs),
                },
            )
        )
        ctx.metadata["pov_texts"] = [item.text for item in plan.povs]
        return ctx
