"""CTA overlay module: keyword/time-range overlays and landing-page tails."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.cat_overlay.config import CatOverlayConfig
from src.video_agent.modules.post.cat_overlay.props import build_cat_overlay_props
from src.video_agent.modules.post.cat_overlay.replace import FfmpegCatReplaceRenderer
from src.video_agent.modules.post.cat_overlay.render import RemotionCatRenderer
from src.video_agent.modules.post.cat_overlay.timeline import compile_cat_timeline
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class CtaOverlayModule(ModuleBase):
    name = "cta_overlay"
    requires = ["video_input"]
    produces = ["cat_video"]

    def __init__(self, renderer=None, replace_renderer=None) -> None:
        self._renderer = renderer
        self._replace_renderer = replace_renderer

    def _get_renderer(self):
        if self._renderer is None:
            self._renderer = RemotionCatRenderer()
        return self._renderer

    def _get_replace_renderer(self):
        if self._replace_renderer is None:
            self._replace_renderer = FfmpegCatReplaceRenderer()
        return self._replace_renderer

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["CtaOverlayConfig is required"]
        if not isinstance(cfg, CatOverlayConfig):
            return ["cfg must be CtaOverlayConfig"]
        issues: list[str] = []

        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))

        # Only keyword triggers need a transcript; time-range triggers don't.
        needs_words = any(t.words for t in cfg.triggers)
        if needs_words and (ctx.transcript is None or not ctx.transcript.words):
            issues.append("transcript missing on context for CTA keyword trigger matching")

        for trigger in cfg.triggers:
            if not Path(trigger.asset_path).exists():
                issues.append(f"CTA asset not found: {trigger.asset_path!r}")
        if cfg.tail_replace and not Path(cfg.tail_replace.asset_path).exists():
            issues.append(f"CTA tail asset not found: {cfg.tail_replace.asset_path!r}")

        if any(t.mode == "overlay" for t in cfg.triggers):
            issues.extend(self._get_renderer().available())
        if cfg.tail_replace or any(t.mode == "replace_after" for t in cfg.triggers):
            issues.extend(self._get_replace_renderer().available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if cfg is None:
            raise ValueError("CtaOverlayConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        probe = probe_media(video.path)
        events = compile_cat_timeline(ctx.transcript, cfg)

        out = cfg.output_path or str(
            Path(video.path).with_suffix("").as_posix() + ".cat.mp4"
        )
        if cfg.tail_replace:
            if cfg.tail_replace.mode == "append":
                rendered = self._get_replace_renderer().append_tail(
                    video.path,
                    cfg.tail_replace.asset_path,
                    cfg.tail_replace.duration_s,
                    out,
                    crf=cfg.crf,
                )
                modes = ["tail_append"]
            else:
                rendered = self._get_replace_renderer().replace_last_video_only(
                    video.path,
                    cfg.tail_replace.asset_path,
                    cfg.tail_replace.duration_s,
                    out,
                    crf=cfg.crf,
                )
                modes = ["tail_replace_video_only"]
            fps = round(probe.fps) or 30
            duration_frames = None
        else:
            modes = sorted({e.mode for e in events})

        replacement_events = [e for e in events if e.mode == "replace_after"]
        if cfg.tail_replace:
            pass
        elif replacement_events:
            event = replacement_events[0]
            rendered = self._get_replace_renderer().replace_after(
                video.path,
                event.asset_path,
                event.start_ms / 1000,
                out,
                crf=cfg.crf,
            )
            fps = round(probe.fps) or 30
            duration_frames = None
        else:
            props = build_cat_overlay_props(probe, events, video.path)
            rendered = self._get_renderer().render(
                video.path,
                props,
                out,
                crf=cfg.crf,
            )
            fps = props["fps"]
            duration_frames = props["durationInFrames"]

        ctx.add_artifact(
            Artifact(
                type="cat_video",
                path=rendered,
                produced_by=self.name,
                meta={
                    "event_count": len(events),
                    "keywords": sorted({e.keyword for e in events}),
                    "modes": modes,
                    "tail_replace_duration_s": (
                        cfg.tail_replace.duration_s if cfg.tail_replace else None
                    ),
                    "fps": fps,
                    "duration_frames": duration_frames,
                    "crf": cfg.crf,
                },
            )
        )
        return ctx


class CatOverlayModule(CtaOverlayModule):
    """Backward-compatible module name for existing jobs/configs."""

    name = "cat_overlay"
