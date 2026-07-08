"""Compile a transcript + triggers into a flat stream of EffectEvent.

Pure function — no I/O — so it stays trivially unit-testable in the same way
``modules/post/subtitle/props.py`` is. The Remotion renderer (Phase 2) will
consume this stream as JSON, but the data model lives here.

Conflict resolution between overlapping events is intentionally NOT done in
this layer. The post-processing pass chain on the render side knows which
effects can coexist (e.g., two R3F shaders can't both own the pass slot),
so dedup happens there with full context. Here we just emit raw events.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from src.video_agent.core.context.media_context import Transcript
from src.video_agent.modules.post.effects.config import SUPPORTED_EFFECTS, EffectsConfig
from src.video_agent.modules.post.effects.triggers import resolve_match

# Default trigger duration per effect, in milliseconds. Tuned for short
# punchy strikes triggered on a single word; users can override per-trigger
# via TriggerSpec.duration_ms.
DEFAULT_DURATION_MS: dict[str, int] = {
    "flash":          150,
    "shake":          300,
    "zoom_punch":     400,
    "zoom":           500,
    "flicker":        500,
    "blur_pulse":     300,
    "vignette_pulse": 500,
    "chroma_glitch":  200,
    "crt_scanline":   500,
    "glitch":         300,
    "film_grain":     600,
}

# Fail at import time if a new SUPPORTED_EFFECTS member was added without a
# duration default — far better than a KeyError surfacing during a render.
_missing_defaults = set(SUPPORTED_EFFECTS) - set(DEFAULT_DURATION_MS.keys())
if _missing_defaults:  # pragma: no cover - structural invariant
    raise RuntimeError(
        f"DEFAULT_DURATION_MS missing entries for: {sorted(_missing_defaults)}; "
        f"every SUPPORTED_EFFECTS member needs a default duration."
    )


#: Sentinel ``triggered_by_word`` for events fired by an explicit time range
#: rather than a transcript word.
TIME_TRIGGERED = -1


class EffectEvent(BaseModel):
    """One scheduled fire of one effect on the rendered timeline."""

    effect: str
    start_ms: int
    end_ms: int
    intensity: float
    #: Index of the transcript word that triggered this event, or
    #: ``TIME_TRIGGERED`` (-1) when fired by an explicit ``time_ranges`` entry.
    #: Kept for debugging and so renderer-side tests can correlate events.
    triggered_by_word: int


def _to_ms(seconds: float) -> int:
    """Match the convention used by modules/post/subtitle/props.py."""
    return round(seconds * 1000)


def compile_timeline(
    transcript: Transcript | None, cfg: EffectsConfig
) -> list[EffectEvent]:
    """Materialise the raw effect event stream from (transcript × triggers).

    Events are sorted by ``(start_ms, effect, triggered_by_word)`` so the
    output is deterministic and diff-friendly. No triggers / no matches → ``[]``.

    Word-based dimensions need a transcript; ``time_ranges`` does not — so a
    trigger with only ``time_ranges`` still fires on a transcript-less video.
    """
    if not cfg.triggers:
        return []

    words = transcript.words if transcript is not None else []
    events: list[EffectEvent] = []

    for trigger in cfg.triggers:
        duration = trigger.duration_ms or DEFAULT_DURATION_MS[trigger.effect]

        # Word-based dimensions (only meaningful with a transcript).
        if words and trigger.match.needs_transcript():
            for idx in sorted(resolve_match(words, trigger.match)):
                start_ms = _to_ms(words[idx].start)
                events.append(
                    EffectEvent(
                        effect=trigger.effect,
                        start_ms=start_ms,
                        end_ms=start_ms + duration,
                        intensity=trigger.intensity,
                        triggered_by_word=idx,
                    )
                )

        # Explicit time ranges: fire for the whole interval, transcript or not.
        for tr in trigger.match.time_ranges:
            events.append(
                EffectEvent(
                    effect=trigger.effect,
                    start_ms=tr.start_ms,
                    end_ms=tr.end_ms,
                    intensity=trigger.intensity,
                    triggered_by_word=TIME_TRIGGERED,
                )
            )

    events.sort(key=lambda e: (e.start_ms, e.effect, e.triggered_by_word))
    return events
