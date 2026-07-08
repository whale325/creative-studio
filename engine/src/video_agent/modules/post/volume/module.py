"""Volume module — adjust audio loudness only, keep the video stream intact."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact
from src.video_agent.modules.post.volume.config import VolumeConfig
from src.video_agent.modules.post.volume.render import FfmpegVolumeRenderer, _has_audio


class VolumeModule(ModuleBase):
    name = "volume"
    requires = ["video_input"]
    produces = ["volume_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or FfmpegVolumeRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if not isinstance(cfg, VolumeConfig):
            return ["cfg must be VolumeConfig"]
        issues = validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        issues.extend(self._renderer.available())
        if not issues:
            video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
            if video is not None and not _has_audio(Path(video.path)):
                issues.append("source video has no audio stream to adjust volume")
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if not isinstance(cfg, VolumeConfig):
            raise ValueError("VolumeConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        if video is None:
            raise ValueError("no input video to adjust volume")
        out = (
            Path(cfg.output_path)
            if cfg.output_path
            else Path(video.path).with_suffix("").with_name(f"{Path(video.path).stem}.volume.mp4")
        )
        final = self._renderer.render(video.path, cfg, out)
        ctx.add_artifact(
            Artifact(
                type="volume_video",
                path=final,
                produced_by=self.name,
                meta={"volume": cfg.volume, "normalize": cfg.normalize},
            )
        )
        return ctx
