"""SubtitleModule — the first concrete post-production module.

Contract: requires ``source_video``; if no transcript is present it transcribes
via ``core.transcript``; renders captions with Remotion; registers a
``burned_video`` artifact. External heavy collaborators (Whisper, Remotion) are
injectable so the module is unit-testable without them.
"""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.core.transcript.service import get_transcriber
from src.video_agent.modules.post.subtitle.config import LIVE_STYLES, SUPPORTED_STYLES, SubtitleConfig
from src.video_agent.modules.post.subtitle.props import build_caption_props
from src.video_agent.modules.post.subtitle.render import RemotionRenderer
from src.video_agent.modules.post.video_input import resolve_video_artifact


class SubtitleModule(ModuleBase):
    name = "subtitle"
    requires = ["source_video"]
    produces = ["burned_video"]

    def __init__(self, transcriber=None, renderer=None) -> None:
        self._transcriber = transcriber
        self._renderer = renderer

    def _get_transcriber(self):
        if self._transcriber is None:
            # 工厂按 env 选 fal(轻,走 FAL_KEY)/ 本地 faster-whisper
            self._transcriber = get_transcriber()
        return self._transcriber

    def _get_renderer(self):
        if self._renderer is None:
            self._renderer = RemotionRenderer()
        return self._renderer

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        cfg = cfg or SubtitleConfig()
        issues: list[str] = []
        if not ctx.source_video or not Path(ctx.source_video).exists():
            issues.append(f"source_video missing or not found: {ctx.source_video!r}")
        if cfg.style not in SUPPORTED_STYLES:
            issues.append(
                f"unknown style {cfg.style!r}; supported: {', '.join(SUPPORTED_STYLES)}"
            )
        elif cfg.style not in LIVE_STYLES:
            issues.append(
                f"style {cfg.style!r} not yet rendered in this build; live: {', '.join(LIVE_STYLES)}"
            )
        issues.extend(self._get_renderer().available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or SubtitleConfig()

        # 1. ensure word-level transcript
        if not ctx.satisfied("transcript"):
            ctx.transcript = self._get_transcriber().transcribe(
                ctx.source_video, language=cfg.language, model_size=cfg.whisper_model
            )

        video = resolve_video_artifact(ctx)
        video_path = video.path if video else ctx.source_video

        # 2. props sized to the current workflow video (incl. top FOV hook if present)
        probe = probe_media(video_path)
        props = build_caption_props(ctx.transcript, probe, cfg, video_path, ctx.hook)

        # 3. render
        out = cfg.output_path or str(
            Path(video_path).with_suffix("").as_posix() + f".{cfg.style}.mp4"
        )
        burned = self._get_renderer().render(video_path, props, out)

        ctx.add_artifact(
            Artifact(
                type="burned_video",
                path=burned,
                produced_by=self.name,
                meta={
                    "style": cfg.style,
                    "word_count": len(ctx.transcript.words),
                    "fps": props["fps"],
                    "duration_frames": props["durationInFrames"],
                },
            )
        )
        return ctx
