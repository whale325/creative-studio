"""Silence-removal module — 去静音/压节奏,转写驱动剪掉过长停顿,保留段拼接。"""

from src.video_agent.modules.post.silence_removal.config import SilenceRemovalConfig
from src.video_agent.modules.post.silence_removal.module import SilenceRemovalModule

__all__ = ["SilenceRemovalConfig", "SilenceRemovalModule"]
