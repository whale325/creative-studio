"""Trim/cut module — keep selected segments, drop the rest."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.trim.config import TrimConfig
from src.video_agent.modules.post.trim.render import FfmpegTrimRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class TrimModule(ModuleBase):
    name = "trim"
    requires = ["video_input"]
    produces = ["trim_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegTrimRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if not isinstance(cfg, TrimConfig):
            return ["cfg must be TrimConfig"]
        issues = validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if not isinstance(cfg, TrimConfig):
            raise ValueError("TrimConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        if video is None:
            raise ValueError("no input video to trim")
        out = (
            Path(cfg.output_path)
            if cfg.output_path
            else Path(video.path).with_suffix("").with_name(f"{Path(video.path).stem}.trim.mp4")
        )
        final = self._renderer.render(video.path, cfg.segments, out, crf=cfg.crf)
        ctx.add_artifact(
            Artifact(
                type="trim_video",
                path=final,
                produced_by=self.name,
                meta={"segments": [s.model_dump() for s in cfg.segments], "crf": cfg.crf},
            )
        )
        return ctx
