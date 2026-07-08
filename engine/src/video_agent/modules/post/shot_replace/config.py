"""Shot-replace config — swap the picture of selected time windows of the main
video with full-screen asset clips, keeping the main video's audio.

每个 replacement 用一段素材(视频/图片)全屏覆盖主视频 [start, end] 区间的画面;
主视频原声保留,素材永远静音。纯 ffmpeg、免费、确定性。
"""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator, model_validator


class ReplacementShot(BaseModel):
    start: float          # 替换区间起点(秒)
    end: float            # 替换区间终点(秒)
    asset_path: str       # 用来覆盖的素材(视频/图片)路径

    @field_validator("start", "end")
    @classmethod
    def _non_negative(cls, v: float) -> float:
        if v < 0:
            raise ValueError("start/end must be non-negative")
        return v

    @field_validator("asset_path")
    @classmethod
    def _asset_path(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("asset_path must not be empty")
        return v.strip()

    @model_validator(mode="after")
    def _ordered(self) -> "ReplacementShot":
        if self.end <= self.start:
            raise ValueError(f"end ({self.end}) must be > start ({self.start})")
        return self


class ShotReplaceConfig(BaseModel):
    replacements: list[ReplacementShot] = Field(default_factory=list)  # 覆盖这些区间
    keep_main_audio: bool = True   # 保留主视频原声(素材永远静音)
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @field_validator("replacements")
    @classmethod
    def _has_replacements(cls, v: list[ReplacementShot]) -> list[ReplacementShot]:
        if not v:
            raise ValueError("at least one replacement is required")
        return v

    @field_validator("crf")
    @classmethod
    def _crf(cls, v: int) -> int:
        if not 0 <= v <= 51:
            raise ValueError("crf must be in [0, 51]")
        return v
