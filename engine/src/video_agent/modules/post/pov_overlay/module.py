"""POV subtitle overlay module."""

from __future__ import annotations

from pathlib import Path
import json

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.pov_overlay.config import PovOverlayConfig
from src.video_agent.modules.post.pov_overlay.config import PovSpec
from src.video_agent.modules.post.pov_overlay.props import build_pov_props
from src.video_agent.modules.post.pov_overlay.render import RemotionPovRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class PovOverlayModule(ModuleBase):
    name = "pov_overlay"
    requires = ["video_input"]
    produces = ["pov_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer or RemotionPovRenderer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["PovOverlayConfig is required"]
        if not isinstance(cfg, PovOverlayConfig):
            return ["cfg must be PovOverlayConfig"]
        issues: list[str] = []
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))
        if cfg.source == "generated":
            plan = ctx.get_artifact("pov_plan")
            if plan is None:
                issues.append("pov_plan artifact missing on context")
            elif not Path(plan.path).exists():
                issues.append(f"pov_plan file not found on disk: {plan.path!r}")
        issues.extend(self._renderer.available())
        return issues

    def _resolve_config(self, ctx: MediaContext, cfg: PovOverlayConfig) -> PovOverlayConfig:
        if cfg.source != "generated":
            return cfg
        plan = ctx.get_artifact("pov_plan")
        data = json.loads(Path(plan.path).read_text(encoding="utf-8"))
        povs = [
            PovSpec(
                text=item["text"],
                start=item.get("start", 0.0),
                end=item.get("end"),
                position=item.get("position", "auto"),
                stickers=item.get("stickers", []),
            )
            for item in data.get("povs", [])
        ]
        return cfg.model_copy(update={"povs": povs})

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if cfg is None:
            raise ValueError("PovOverlayConfig is required")
        cfg = self._resolve_config(ctx, cfg)
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        video_path = video.path
        probe = probe_media(video_path)
        props = build_pov_props(probe, cfg, video_path)
        out = cfg.output_path or str(Path(video_path).with_suffix("").as_posix() + ".pov.mp4")
        rendered = self._renderer.render(video_path, props, out, crf=cfg.crf)
        ctx.add_artifact(
            Artifact(
                type="pov_video",
                path=rendered,
                produced_by=self.name,
                meta={
                    "event_count": len(cfg.povs),
                    "positions": [event["position"] for event in props["events"]],
                },
            )
        )
        return ctx
