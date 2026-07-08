"""EffectsModule — applies visual effects on top of a burned video.

Contract: requires the ``burned_video`` artifact (so subtitles are already
baked in); consumes ``ctx.transcript`` for word-timed triggers; produces an
``effected_video`` artifact. The heavy renderer (Remotion) is injectable so
the module is unit-testable.
"""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.effects.config import (
    LIVE_EFFECTS,
    SUPPORTED_EFFECTS,
    EffectsConfig,
)
from src.video_agent.modules.post.effects.props import build_effects_props
from src.video_agent.modules.post.effects.render import RemotionEffectsRenderer
from src.video_agent.modules.post.effects.timeline import compile_timeline
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class EffectsModule(ModuleBase):
    name = "effects"
    requires = ["video_input"]
    produces = ["effected_video"]

    def __init__(self, renderer=None) -> None:
        self._renderer = renderer

    def _get_renderer(self):
        if self._renderer is None:
            self._renderer = RemotionEffectsRenderer()
        return self._renderer

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        cfg = cfg or EffectsConfig()
        issues: list[str] = []

        # 1. upstream artifact must exist on disk (orchestrator only checks
        # the artifact is registered; the file behind it may still be missing).
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))

        # 2. config sanity — Pydantic already enforced per-trigger correctness,
        # so here we only check cross-field invariants.
        if not cfg.triggers:
            issues.append("no triggers configured; effects module would be a no-op")

        # 3. emphasis-based trigger needs at least one emphasis word to be
        # meaningful; warn (not block) so users can wire it up before the
        # detector module exists.
        needs_emphasis = any(t.match.emphasis for t in cfg.triggers)
        if needs_emphasis:
            tx = ctx.transcript
            if tx is None or not any(w.emphasis for w in tx.words):
                issues.append(
                    "trigger uses match.emphasis=True but transcript has no "
                    "emphasis-tagged words; trigger will never fire"
                )

        # 4. surface effects not yet implemented (analogous to subtitle's
        # SUPPORTED vs LIVE split).
        unsupported_live = [
            t.effect for t in cfg.triggers if t.effect not in LIVE_EFFECTS
        ]
        if unsupported_live:
            live_str = ", ".join(LIVE_EFFECTS) if LIVE_EFFECTS else "(none yet)"
            issues.append(
                f"effects not yet rendered in this build: "
                f"{', '.join(sorted(set(unsupported_live)))}; live: {live_str}"
            )

        # Defence in depth — Pydantic should have caught this already, but if
        # someone constructs an EffectsConfig outside the validator path…
        unknown = [t.effect for t in cfg.triggers if t.effect not in SUPPORTED_EFFECTS]
        if unknown:
            issues.append(f"unknown effect(s): {', '.join(sorted(set(unknown)))}")

        # 5. renderer-side prerequisites (npx / node_modules). Match subtitle.
        issues.extend(self._get_renderer().available())

        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or EffectsConfig()

        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)

        # 1. probe the *burned* video — it may differ from source_video (e.g.
        # if the subtitle module changed fps/resolution, which it currently
        # doesn't, but the contract says we should not assume).
        probe = probe_media(video.path)

        # 2. compile timeline (no I/O — pure)
        events = compile_timeline(ctx.transcript, cfg)

        # 3. props for the Remotion side
        props = build_effects_props(probe, events, cfg, video.path)

        # 4. render
        out = cfg.output_path or str(
            Path(video.path).with_suffix("").as_posix() + ".effects.mp4"
        )
        effected = self._get_renderer().render(
            video.path, props, out,
            crf=cfg.crf,
            ffmpeg_preset=cfg.ffmpeg_preset,
        )

        ctx.add_artifact(
            Artifact(
                type="effected_video",
                path=effected,
                produced_by=self.name,
                meta={
                    "event_count": len(events),
                    "effects_used": sorted({e.effect for e in events}),
                    "fps": props["fps"],
                    "duration_frames": props["durationInFrames"],
                    "crf": cfg.crf,
                },
            )
        )
        return ctx
