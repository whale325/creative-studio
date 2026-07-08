"""Color-grading module — apply deterministic ffmpeg eq/preset color grade."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.color.config import ColorConfig
from src.video_agent.modules.post.color.render import FfmpegColorRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class ColorModule(ModuleBase):
    name = "color"
    requires = ["video_input"]
    produces = ["color_graded_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegColorRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if not isinstance(cfg, ColorConfig):
            return ["cfg must be ColorConfig"]
        issues = validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if not isinstance(cfg, ColorConfig):
            raise ValueError("ColorConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        if video is None:
            raise ValueError("no input video to color grade")
        out = (
            Path(cfg.output_path)
            if cfg.output_path
            else Path(video.path).with_suffix("").with_name(f"{Path(video.path).stem}.color.mp4")
        )
        final = self._renderer.render(video.path, cfg, out)
        ctx.add_artifact(
            Artifact(
                type="color_graded_video",
                path=final,
                produced_by=self.name,
                meta={
                    "preset": cfg.preset,
                    "brightness": cfg.brightness,
                    "contrast": cfg.contrast,
                    "saturation": cfg.saturation,
                    "gamma": cfg.gamma,
                    "crf": cfg.crf,
                },
            )
        )
        return ctx
