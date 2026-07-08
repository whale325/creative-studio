"""Stabilize module — deterministic, free ffmpeg shake removal (vidstab/deshake)."""

from src.video_agent.modules.post.stabilize.config import StabilizeConfig
from src.video_agent.modules.post.stabilize.module import StabilizeModule

__all__ = ["StabilizeConfig", "StabilizeModule"]
