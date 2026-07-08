"""Build Remotion props for POV overlays."""

from __future__ import annotations

from src.video_agent.core.media.probe import MediaProbe
from src.video_agent.modules.post.pov_overlay.config import PovOverlayConfig, PovSpec


def resolve_pov_position(spec: PovSpec, cfg: PovOverlayConfig) -> str:
    if spec.position != "auto":
        return spec.position
    occupied = set(cfg.screen_layout.occupied_zones)
    for zone in cfg.screen_layout.preferred_order:
        if zone not in occupied:
            return zone
    return cfg.screen_layout.preferred_order[0]


def build_pov_props(
    probe: MediaProbe,
    cfg: PovOverlayConfig,
    video_src: str,
) -> dict:
    fps = round(probe.fps) or 30
    events = []
    for spec in cfg.povs:
        end = spec.end if spec.end is not None else probe.duration
        events.append({
            "text": spec.text,
            "startMs": round(spec.start * 1000),
            "endMs": round(end * 1000),
            "position": resolve_pov_position(spec, cfg),
            "stickers": spec.stickers,
            "variant": cfg.variant,
            "bbox": cfg.bbox,
            "fontSize": round(probe.height * cfg.font_size_ratio) if cfg.font_size_ratio else None,
            "color": cfg.color,
            "strokeColor": cfg.stroke_color,
            "strokeWidth": round(probe.height * cfg.stroke_width_ratio) if cfg.stroke_width_ratio else None,
            "maxWidth": round(probe.width * cfg.max_width_ratio) if cfg.max_width_ratio else None,
        })
    return {
        "videoSrc": video_src,
        "events": events,
        "width": probe.width,
        "height": probe.height,
        "fps": fps,
        "durationInFrames": max(1, round(probe.duration * fps)),
    }
