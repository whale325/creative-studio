"""Color-grading config — deterministic ffmpeg `eq` adjustments + named presets.

覆盖最常见的调色诉求:整体提亮/压暗、对比度、饱和度、gamma 的逐帧校正,以及
一键风格预设(暖/冷/鲜艳/黑白/电影感)。全部走 ffmpeg `eq` 滤镜,免费、确定性、
无 AI。preset != "none" 时在用户手调值的基础上叠加/覆盖该预设的合理默认。
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, field_validator


class ColorConfig(BaseModel):
    preset: Literal["none", "warm", "cool", "vivid", "bw", "cinematic"] = "none"
    brightness: float = 0.0     # -1..1   ffmpeg eq brightness
    contrast: float = 1.0       # 0..3    ffmpeg eq contrast
    saturation: float = 1.0     # 0..3    ffmpeg eq saturation
    gamma: float = 1.0          # 0.1..3  ffmpeg eq gamma
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @field_validator("brightness")
    @classmethod
    def _brightness_range(cls, v: float) -> float:
        if not -1.0 <= v <= 1.0:
            raise ValueError("brightness must be in [-1, 1]")
        return v

    @field_validator("contrast")
    @classmethod
    def _contrast_range(cls, v: float) -> float:
        if not 0.0 <= v <= 3.0:
            raise ValueError("contrast must be in [0, 3]")
        return v

    @field_validator("saturation")
    @classmethod
    def _saturation_range(cls, v: float) -> float:
        if not 0.0 <= v <= 3.0:
            raise ValueError("saturation must be in [0, 3]")
        return v

    @field_validator("gamma")
    @classmethod
    def _gamma_range(cls, v: float) -> float:
        if not 0.1 <= v <= 3.0:
            raise ValueError("gamma must be in [0.1, 3]")
        return v
