"""Build Remotion props for asset sticker overlays."""

from __future__ import annotations

from src.video_agent.core.media.probe import MediaProbe
from src.video_agent.modules.post.sticker_overlay.config import StickerOverlayConfig


def build_sticker_overlay_props(
    probe: MediaProbe,
    cfg: StickerOverlayConfig,
    video_src: str,
) -> dict:
    fps = round(probe.fps) or 30
    events = []
    for item in cfg.stickers:
        end = item.end if item.end is not None else min(probe.duration, item.start + 3.0)
        events.append(
            {
                "text": item.label or "",
                "startMs": round(item.start * 1000),
                "endMs": round(end * 1000),
                "kind": "sticker_asset",
                "position": "center",
                "gridPosition": item.grid_position,
                "assetSrc": item.asset_path,
                "widthRatio": item.width_ratio,
                "heightRatio": item.height_ratio,
                "opacity": item.opacity,
                "rotationDeg": item.rotation_deg,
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
