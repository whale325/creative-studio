"""CTA overlay config.

CTA overlay means: when transcript keywords are heard, render a fixed image or
video asset over the current video, or replace the remainder of the source with
a landing-page clip after a heard phrase.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from src.video_agent.modules.post.timerange import TimeRange

Position = Literal[
    "center",
    "top_left",
    "top_right",
    "bottom_left",
    "bottom_right",
    "bottom_center",
]
AssetType = Literal["auto", "image", "video"]
CatMode = Literal["overlay", "replace_after"]


class CatTrigger(BaseModel):
    #: Fire when one of these keywords is heard (needs a transcript). Mutually
    #: optional with ``time_ranges`` — supply at least one of the two.
    words: list[str] = Field(default_factory=list)
    #: Fire on these explicit second intervals (transcript-independent). This is
    #: what the operator means by "贴纸 warning at 0.01–0.03 and 0.04–0.06s".
    #: Only valid in ``overlay`` mode; each range becomes its own overlay window.
    time_ranges: list[TimeRange] = Field(default_factory=list)
    asset_path: str
    mode: CatMode = "overlay"
    asset_type: AssetType = "auto"
    duration_ms: int = 1200
    position: Position = "center"
    width_ratio: float = 0.72
    opacity: float = 1.0
    enter: Literal["fade", "pop", "none"] = "pop"

    @field_validator("words")
    @classmethod
    def _clean_words(cls, v: list[str]) -> list[str]:
        return [w.strip() for w in v if w.strip()]

    @model_validator(mode="after")
    def _has_trigger_source(self) -> "CatTrigger":
        if not self.words and not self.time_ranges:
            raise ValueError(
                "CatTrigger needs at least one keyword (words) or one time_ranges entry"
            )
        if self.time_ranges and self.mode == "replace_after":
            raise ValueError(
                "time_ranges is only supported in overlay mode, not replace_after"
            )
        return self

    @field_validator("asset_path")
    @classmethod
    def _asset_path_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("asset_path must not be empty")
        return v.strip()

    @field_validator("duration_ms")
    @classmethod
    def _positive_duration(cls, v: int) -> int:
        if v <= 0:
            raise ValueError("duration_ms must be positive")
        return v

    @field_validator("width_ratio", "opacity")
    @classmethod
    def _ratio_range(cls, v: float) -> float:
        if not 0.0 < v <= 1.0:
            raise ValueError("ratio values must be in (0, 1]")
        return v


class CatTailReplace(BaseModel):
    asset_path: str
    duration_s: float = 3.0
    mode: Literal["replace", "append"] = "replace"

    @field_validator("asset_path")
    @classmethod
    def _asset_path_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("asset_path must not be empty")
        return v.strip()

    @field_validator("duration_s")
    @classmethod
    def _positive_duration(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("duration_s must be positive")
        return v


class CatOverlayConfig(BaseModel):
    triggers: list[CatTrigger] = Field(default_factory=list)
    tail_replace: CatTailReplace | None = None
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @model_validator(mode="after")
    def _has_work(self) -> "CatOverlayConfig":
        if not self.triggers and self.tail_replace is None:
            raise ValueError("at least one CTA trigger or tail_replace is required")
        return self

    @field_validator("crf")
    @classmethod
    def _crf_range(cls, v: int) -> int:
        if not 0 <= v <= 51:
            raise ValueError("crf must be in [0, 51]")
        return v
