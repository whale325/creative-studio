"""Denoise module — deterministic ffmpeg noise reduction (video and/or audio)."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.denoise.config import DenoiseConfig
from src.video_agent.modules.post.denoise.render import FfmpegDenoiseRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class DenoiseModule(ModuleBase):
    name = "denoise"
    requires = ["video_input"]
    produces = ["denoised_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegDenoiseRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if not isinstance(cfg, DenoiseConfig):
            return ["cfg must be DenoiseConfig"]
        issues = validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if not isinstance(cfg, DenoiseConfig):
            raise ValueError("DenoiseConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        if video is None:
            raise ValueError("no input video to denoise")
        out = (
            Path(cfg.output_path)
            if cfg.output_path
            else Path(video.path).with_suffix("").with_name(f"{Path(video.path).stem}.denoise.mp4")
        )
        final = self._renderer.render(video.path, cfg, out)
        ctx.add_artifact(
            Artifact(
                type="denoised_video",
                path=final,
                produced_by=self.name,
                meta={
                    "target": cfg.target,
                    "strength": cfg.strength,
                    "crf": cfg.crf,
                },
            )
        )
        return ctx
