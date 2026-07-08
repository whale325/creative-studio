"""PiP overlay module."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.pip_overlay.config import PipOverlayConfig
from src.video_agent.modules.post.pip_overlay.render import FfmpegPipRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class PipOverlayModule(ModuleBase):
    name = "pip_overlay"
    requires = ["video_input"]
    produces = ["pip_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegPipRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["PipOverlayConfig is required"]
        if not isinstance(cfg, PipOverlayConfig):
            return ["cfg must be PipOverlayConfig"]
        issues: list[str] = []
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))
        for spec in cfg.overlays:
            if not Path(spec.video_path).exists():
                issues.append(f"PiP video not found: {spec.video_path!r}")
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if cfg is None:
            raise ValueError("PipOverlayConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        current = video.path
        final = None
        for i, spec in enumerate(cfg.overlays):
            out = (
                Path(cfg.output_path)
                if i == len(cfg.overlays) - 1 and cfg.output_path
                else Path(current).with_suffix("").with_name(f"{Path(current).stem}.pip-{i:03d}.mp4")
            )
            final = self._renderer.render(current, spec, out, crf=cfg.crf)
            current = final
        ctx.add_artifact(
            Artifact(
                type="pip_video",
                path=final or current,
                produced_by=self.name,
                meta={"overlay_count": len(cfg.overlays), "crf": cfg.crf},
            )
        )
        return ctx
