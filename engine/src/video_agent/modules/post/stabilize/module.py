"""Stabilize module — deterministic ffmpeg shake removal."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.stabilize.config import StabilizeConfig
from src.video_agent.modules.post.stabilize.render import FfmpegStabilizeRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class StabilizeModule(ModuleBase):
    name = "stabilize"
    requires = ["video_input"]
    produces = ["stabilized_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegStabilizeRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if not isinstance(cfg, StabilizeConfig):
            return ["cfg must be StabilizeConfig"]
        issues = validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if not isinstance(cfg, StabilizeConfig):
            raise ValueError("StabilizeConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        if video is None:
            raise ValueError("no input video to stabilize")
        out = (
            Path(cfg.output_path)
            if cfg.output_path
            else Path(video.path).with_suffix("").with_name(f"{Path(video.path).stem}.stab.mp4")
        )
        final = self._renderer.render(video.path, cfg, out)
        ctx.add_artifact(
            Artifact(
                type="stabilized_video",
                path=final,
                produced_by=self.name,
                meta={
                    "shakiness": cfg.shakiness,
                    "smoothing": cfg.smoothing,
                    "zoom": cfg.zoom,
                    "crf": cfg.crf,
                },
            )
        )
        return ctx
