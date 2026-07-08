"""Transition module: visual transitions + generated SFX."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.transitions.audio import FfmpegTransitionSfxMixer
from src.video_agent.modules.post.transitions.config import TransitionConfig
from src.video_agent.modules.post.transitions.props import build_transition_props
from src.video_agent.modules.post.transitions.render import RemotionTransitionRenderer
from src.video_agent.modules.post.transitions.timeline import compile_transition_timeline
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class TransitionModule(ModuleBase):
    name = "transitions"
    requires = ["video_input"]
    produces = ["transitioned_video"]

    def __init__(self, renderer=None, sfx_mixer=None) -> None:
        self._renderer = renderer
        self._sfx_mixer = sfx_mixer or FfmpegTransitionSfxMixer()

    def _get_renderer(self):
        if self._renderer is None:
            self._renderer = RemotionTransitionRenderer()
        return self._renderer

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["TransitionConfig is required"]
        if not isinstance(cfg, TransitionConfig):
            return ["cfg must be TransitionConfig"]
        issues: list[str] = []
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))
        issues.extend(self._get_renderer().available())
        if cfg.generated_sfx_fallback and any(t.sfx for t in cfg.transitions):
            issues.extend(self._sfx_mixer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if cfg is None:
            raise ValueError("TransitionConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        probe = probe_media(video.path)
        events = compile_transition_timeline(cfg)
        props = build_transition_props(probe, events, video.path)

        out = Path(
            cfg.output_path
            or Path(video.path).with_suffix("").as_posix() + ".transitions.mp4"
        )
        visual_out = out
        if cfg.generated_sfx_fallback and any(e.sfx for e in events):
            visual_out = out.with_name(f"{out.stem}.visual.mp4")

        rendered = self._get_renderer().render(
            video.path,
            props,
            visual_out,
            crf=cfg.crf,
        )
        final = rendered
        if cfg.generated_sfx_fallback and any(e.sfx for e in events):
            final = self._sfx_mixer.mix(rendered, events, out)
            Path(rendered).unlink(missing_ok=True)

        ctx.add_artifact(
            Artifact(
                type="transitioned_video",
                path=final,
                produced_by=self.name,
                meta={
                    "event_count": len(events),
                    "transitions_used": sorted({e.transition for e in events}),
                    "sfx_used": sorted({e.sfx for e in events if e.sfx}),
                    "generated_sfx_fallback": cfg.generated_sfx_fallback,
                    "fps": props["fps"],
                    "duration_frames": props["durationInFrames"],
                    "crf": cfg.crf,
                },
            )
        )
        return ctx
