"""Build Remotion props for UI/sticker overlays."""

from __future__ import annotations

from src.video_agent.core.media.probe import MediaProbe
from src.video_agent.modules.post.ui_overlay.config import UiOverlayConfig


def build_ui_overlay_props(
    probe: MediaProbe,
    cfg: UiOverlayConfig,
    video_src: str,
) -> dict:
    fps = round(probe.fps) or 30
    events = []
    for item in cfg.overlays:
        end = item.end if item.end is not None else min(probe.duration, item.start + 3.0)
        events.append(
            {
                "text": item.text,
                "startMs": round(item.start * 1000),
                "endMs": round(end * 1000),
                "kind": item.kind,
                "position": item.position,
                "icon": item.icon,
                "accentColor": item.accent_color,
                "backgroundColor": item.background_color,
                "textColor": item.text_color,
            }
        )
    return {
        "videoSrc": video_src,
        "events": events,
        "width": probe.width,
        "height": probe.height,
        "fps": fps,
        "durationInFrames": max(1, round(probe.duration * fps)),
    }
