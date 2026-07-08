"""Silence-removal config — transcript-driven "remove gaps/silence" (Descript 风格).

转写驱动、纯本地、零成本：用词级时间戳找出相邻词之间过长的停顿(静音),把这些
区间从视频里剪掉,保留段补集后重新拼接,达到压节奏的效果。``max_gap_s`` 是判定
静音的阈值,``keep_pad_s`` 在静音两侧各留一点呼吸感,``trim_edges`` 额外裁掉首词
前 / 末词后的长静音(片头片尾死气)。
"""

from __future__ import annotations

from pydantic import BaseModel, field_validator


class SilenceRemovalConfig(BaseModel):
    max_gap_s: float = 0.6          # 相邻词间隔超过此值视为静音,需压缩
    keep_pad_s: float = 0.15        # 静音两侧各保留这么多秒,避免太急促
    trim_edges: bool = True         # 首词前 / 末词后的长静音也裁掉,各留 keep_pad_s
    language: str | None = None     # 传给转写器
    whisper_model: str = "base"     # 本地 faster-whisper 模型尺寸
    input_artifact_type: str | None = None  # 指定基于哪个视频 artifact;None=source_video
    output_path: str | None = None
    crf: int = 18

    @field_validator("max_gap_s")
    @classmethod
    def _positive_gap(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("max_gap_s must be > 0")
        return v

    @field_validator("keep_pad_s")
    @classmethod
    def _non_negative_pad(cls, v: float) -> float:
        if v < 0:
            raise ValueError("keep_pad_s must be non-negative")
        return v
