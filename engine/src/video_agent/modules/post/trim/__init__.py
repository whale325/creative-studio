"""Trim / cut module — keep selected time segments, drop the rest."""

from src.video_agent.modules.post.trim.config import KeepSegment, TrimConfig
from src.video_agent.modules.post.trim.module import TrimModule

__all__ = ["KeepSegment", "TrimConfig", "TrimModule"]
