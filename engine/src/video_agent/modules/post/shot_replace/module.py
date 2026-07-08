"""Shot-replace module — swap picture of selected windows with full-screen assets."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.shot_replace.config import ShotReplaceConfig
from src.video_agent.modules.post.shot_replace.render import FfmpegShotReplaceRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class ShotReplaceModule(ModuleBase):
    name = "shot_replace"
    requires = ["video_input"]
    produces = ["shot_replaced_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegShotReplaceRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["ShotReplaceConfig is required"]
        if not isinstance(cfg, ShotReplaceConfig):
            return ["cfg must be ShotReplaceConfig"]
        issues: list[str] = []
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))
        for rep in cfg.replacements:
            if not Path(rep.asset_path).exists():
                issues.append(f"replacement asset not found: {rep.asset_path!r}")
        issues.extend(self._renderer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if not isinstance(cfg, ShotReplaceConfig):
            raise ValueError("ShotReplaceConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        if video is None:
            raise ValueError("no input video for shot replace")
        out = (
            Path(cfg.output_path)
            if cfg.output_path
            else Path(video.path).with_suffix("").with_name(f"{Path(video.path).stem}.shot_replace.mp4")
        )
        final = self._renderer.render(video.path, cfg, out)
        ctx.add_artifact(
            Artifact(
                type="shot_replaced_video",
                path=final,
                produced_by=self.name,
                meta={
                    "replacements": len(cfg.replacements),
                    "keep_main_audio": cfg.keep_main_audio,
                    "crf": cfg.crf,
                },
            )
        )
        return ctx
