"""Asset-based sticker overlay module."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.sticker_overlay.config import StickerOverlayConfig
from src.video_agent.modules.post.sticker_overlay.props import build_sticker_overlay_props
from src.video_agent.modules.post.ui_overlay.render import RemotionUiOverlayRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class StickerOverlayModule(ModuleBase):
    name = "sticker_overlay"
    requires = ["video_input"]
    produces = ["sticker_overlay_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or RemotionUiOverlayRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["StickerOverlayConfig is required"]
        if not isinstance(cfg, StickerOverlayConfig):
            return ["cfg must be StickerOverlayConfig"]
        issues: list[str] = []
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if cfg is None:
            raise ValueError("StickerOverlayConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        probe = probe_media(video.path)
        props = build_sticker_overlay_props(probe, cfg, video.path)
        out = cfg.output_path or str(Path(video.path).with_suffix("").as_posix() + ".sticker_overlay.mp4")
        rendered = self._renderer.render(video.path, props, out, crf=cfg.crf)
        ctx.add_artifact(
            Artifact(
                type="sticker_overlay_video",
                path=rendered,
                produced_by=self.name,
                meta={
                    "sticker_count": len(cfg.stickers),
                    "grid_positions": [item.grid_position for item in cfg.stickers],
                },
            )
        )
        return ctx
