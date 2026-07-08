"""Volume / loudness module — adjust audio level only, keep video stream intact."""

from src.video_agent.modules.post.volume.config import VolumeConfig
from src.video_agent.modules.post.volume.module import VolumeModule

__all__ = ["VolumeConfig", "VolumeModule"]
