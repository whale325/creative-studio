"""Trim/cut config — keep one or more [start, end] segments, concat in order.

覆盖最常见的剪辑诉求:"只要中间事故的片段"(单段保留)、"开头太多只要后半"(头部裁掉)、
多段保留拼接。按秒指定;end 省略 = 到结尾。其余部分被丢弃。
"""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator, model_validator


class KeepSegment(BaseModel):
    start: float = 0.0          # 保留区间起点(秒)
    end: float | None = None    # 保留区间终点(秒);None = 到视频结尾

    @field_validator("start")
    @classmethod
    def _non_negative(cls, v: float) -> float:
        if v < 0:
            raise ValueError("start must be non-negative")
        return v

    @model_validator(mode="after")
    def _ordered(self) -> "KeepSegment":
        if self.end is not None and self.end <= self.start:
            raise ValueError(f"end ({self.end}) must be > start ({self.start})")
        return self


class TrimConfig(BaseModel):
    segments: list[KeepSegment] = Field(default_factory=list)  # 保留这些区间,按顺序拼接
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @field_validator("segments")
    @classmethod
    def _has_segments(cls, v: list[KeepSegment]) -> list[KeepSegment]:
        if not v:
            raise ValueError("at least one keep segment is required")
        return v
