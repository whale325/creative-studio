"""Build Remotion props for TransitionComposition."""

from __future__ import annotations

import math

from src.video_agent.core.media.probe import MediaProbe
from src.video_agent.modules.post.transitions.timeline import TransitionEvent

_TAIL_PADDING_S = 0.5


def build_transition_props(
    probe: MediaProbe,
    events: list[TransitionEvent],
    video_src: str,
) -> dict:
    fps = round(probe.fps) or 30
    return {
        "videoSrc": video_src,
        "width": probe.width,
        "height": probe.height,
        "fps": fps,
        "durationInFrames": max(1, math.ceil((probe.duration + _TAIL_PADDING_S) * fps)),
        "events": [
            {
                "transition": e.transition,
                "startMs": e.start_ms,
                "endMs": e.end_ms,
                "intensity": e.intensity,
                "direction": e.direction,
            }
            for e in events
        ],
    }

