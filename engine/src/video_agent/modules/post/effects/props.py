"""Build the Remotion props payload for EffectsComposition.

Mirrors the structure of ``modules/post/subtitle/props.py``: pure function,
no I/O, exhaustively unit-testable. The shape is intentionally minimal —
the Python side did all the timing work, the renderer just plays the stream.
"""

from __future__ import annotations

import math

from src.video_agent.core.media.probe import MediaProbe
from src.video_agent.modules.post.effects.config import EffectsConfig
from src.video_agent.modules.post.effects.timeline import EffectEvent

# Match subtitle's convention — gives the last event room to finish if it
# was triggered on the very last word.
_TAIL_PADDING_S = 0.5


def build_effects_props(
    probe: MediaProbe,
    events: list[EffectEvent],
    cfg: EffectsConfig,  # noqa: ARG001 (reserved for future render-side knobs)
    video_src: str,
) -> dict:
    """Convert a compiled event stream + probe into Remotion props."""
    fps = round(probe.fps) or 30
    duration_in_frames = max(1, math.ceil((probe.duration + _TAIL_PADDING_S) * fps))

    return {
        "videoSrc": video_src,
        "width": probe.width,
        "height": probe.height,
        "fps": fps,
        "durationInFrames": duration_in_frames,
        "events": [
            {
                "effect": e.effect,
                "startMs": e.start_ms,
                "endMs": e.end_ms,
                "intensity": e.intensity,
            }
            for e in events
        ],
    }
