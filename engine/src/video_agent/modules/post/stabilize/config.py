"""Stabilize config — deterministic, free ffmpeg shake removal.

防抖后期:优先 libvidstab 两遍(检测 → 变换+锐化),无 vidstab 时退回单遍 deshake。
``shakiness`` 越大检测越激进;``smoothing`` 是平滑窗口(越大画面越稳但更"飘");
``zoom`` 可选放大(>0 裁掉补偿黑边,<0 缩小)。
"""

from __future__ import annotations

from pydantic import BaseModel, field_validator


class StabilizeConfig(BaseModel):
    shakiness: int = 5          # 抖动检测强度(1..10)
    smoothing: int = 10         # 平滑窗口帧数(>=0)
    zoom: float = 0.0           # 放大补黑边(-5..5);0 = 不缩放
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @field_validator("shakiness")
    @classmethod
    def _shakiness_range(cls, v: int) -> int:
        if not 1 <= v <= 10:
            raise ValueError("shakiness must be between 1 and 10")
        return v

    @field_validator("smoothing")
    @classmethod
    def _smoothing_non_negative(cls, v: int) -> int:
        if v < 0:
            raise ValueError("smoothing must be non-negative")
        return v

    @field_validator("zoom")
    @classmethod
    def _zoom_range(cls, v: float) -> float:
        if not -5.0 <= v <= 5.0:
            raise ValueError("zoom must be between -5 and 5")
        return v
