"""Build Remotion props for CatComposition."""

from __future__ import annotations

import math

from src.video_agent.core.media.probe import MediaProbe
from src.video_agent.modules.post.cat_overlay.timeline import CatOverlayEvent

_TAIL_PADDING_S = 0.5


def build_cat_overlay_props(
    probe: MediaProbe,
    events: list[CatOverlayEvent],
    video_src: str,
) -> dict:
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
                "assetSrc": e.asset_path,
                "assetType": e.asset_type,
                "mode": e.mode,
                "startMs": e.start_ms,
                "endMs": e.end_ms,
                "keyword": e.keyword,
                "position": e.position,
                "widthRatio": e.width_ratio,
                "opacity": e.opacity,
                "enter": e.enter,
            }
            for e in events
        ],
    }
