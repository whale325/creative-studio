"""Filler-removal module — 去口头禅,转写驱动剪掉语气词区间,保留段拼接。"""

from src.video_agent.modules.post.filler_removal.config import FillerRemovalConfig
from src.video_agent.modules.post.filler_removal.module import FillerRemovalModule

__all__ = ["FillerRemovalConfig", "FillerRemovalModule"]
