"""Denoise config — deterministic, free ffmpeg noise reduction.

降噪后期:视频走 ``hqdn3d`` 空间+时间降噪,音频走 ``afftdn`` FFT 去底噪。
``target`` 选只降视频 / 只降音频 / 两者都降;``strength`` (0..1) 线性映射到
两个滤镜的强度,越大降噪越狠(但越容易糊画面 / 闷声)。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, field_validator


class DenoiseConfig(BaseModel):
    target: Literal["video", "audio", "both"] = "both"  # 降噪对象
    strength: float = 0.5       # 降噪强度(0..1),线性映射到滤镜参数
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @field_validator("strength")
    @classmethod
    def _strength_range(cls, v: float) -> float:
        if not 0.0 <= v <= 1.0:
            raise ValueError("strength must be between 0 and 1")
        return v
