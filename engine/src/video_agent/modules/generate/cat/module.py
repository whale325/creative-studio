"""CAT script generation module."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.generate.cat.config import CatScriptConfig
from src.video_agent.modules.generate.cat.script import build_cat_script


class CatScriptModule(ModuleBase):
    name = "cat_script"
    requires: list[str] = []
    produces = ["cat_script"]

    def __init__(self, generator=None) -> None:
        self._generator = generator

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["CatScriptConfig is required"]
        if not isinstance(cfg, CatScriptConfig):
            return ["cfg must be CatScriptConfig"]
        return []

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or CatScriptConfig(topic="untitled")
        script = (
            self._generator.generate(cfg)
            if self._generator is not None
            else build_cat_script(cfg)
        )

        out = Path(cfg.output_path or f"projects/{ctx.project_id}/cat_script.json")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(script.model_dump_json(indent=2), encoding="utf-8")

        ctx.add_artifact(
            Artifact(
                type="cat_script",
                path=str(out),
                produced_by=self.name,
                meta={
                    "title": script.title,
                    "language": script.language,
                    "section_count": len(script.sections),
                    "duration_seconds": script.duration_seconds,
                },
            )
        )
        ctx.metadata["cat_script_text"] = script.full_text
        return ctx

