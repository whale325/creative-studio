"""Volume/loudness config — adjust audio level only, video stream untouched.

覆盖最常见的调音诉求:"声音太小放大一倍"(volume=2.0)、"整段静音"(volume=0)、
"不同素材响度不一致,统一响度"(normalize=True 走 loudnorm)。只改音频,视频无损 copy。
"""

from __future__ import annotations

from pydantic import BaseModel, field_validator


class VolumeConfig(BaseModel):
    volume: float = 1.0          # 线性音量倍数;1.0=不变, 0=静音, 2.0=两倍
    normalize: bool = False      # True 时用 loudnorm 响度归一,忽略 volume
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18               # 与其它模块对齐;本模块视频走 copy,不实际使用

    @field_validator("volume")
    @classmethod
    def _in_range(cls, v: float) -> float:
        if v < 0 or v > 4:
            raise ValueError("volume must be in [0, 4]")
        return v
