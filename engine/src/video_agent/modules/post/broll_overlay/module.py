"""B-roll overlay module."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.broll_overlay.config import BrollOverlayConfig
from src.video_agent.modules.post.broll_overlay.render import FfmpegBrollRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class BrollOverlayModule(ModuleBase):
    name = "broll_overlay"
    requires = ["video_input"]
    produces = ["broll_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegBrollRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["BrollOverlayConfig is required"]
        if not isinstance(cfg, BrollOverlayConfig):
            return ["cfg must be BrollOverlayConfig"]
        issues: list[str] = []
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))
        for spec in cfg.brolls:
            if not Path(spec.asset_path).exists():
                issues.append(f"B-roll asset not found: {spec.asset_path!r}")
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if cfg is None:
            raise ValueError("BrollOverlayConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        current = video.path
        final = None
        for i, spec in enumerate(cfg.brolls):
            out = (
                Path(cfg.output_path)
                if i == len(cfg.brolls) - 1 and cfg.output_path
                else Path(current).with_suffix("").with_name(f"{Path(current).stem}.broll-{i:03d}.mp4")
            )
            final = self._renderer.render(current, spec, out, crf=cfg.crf)
            current = final
        ctx.add_artifact(
            Artifact(
                type="broll_video",
                path=final or current,
                produced_by=self.name,
                meta={
                    "broll_count": len(cfg.brolls),
                    "assets": [
                        {
                            "path": spec.asset_path,
                            "label": spec.label,
                            "license": spec.license,
                            "start": spec.start,
                            "end": spec.end,
                            "mode": spec.mode,
                        }
                        for spec in cfg.brolls
                    ],
                    "crf": cfg.crf,
                },
            )
        )
        return ctx
