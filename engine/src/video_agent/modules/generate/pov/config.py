"""POV text generation config."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

PovGenerateStyle = Literal["auto", "short_drama_ad", "news_alert", "deal_alert", "safety_alert"]
PovGenerateLanguage = Literal["auto", "en", "zh"]


class PovGenerateConfig(BaseModel):
    style: PovGenerateStyle = "auto"
    count: int = 2
    language: PovGenerateLanguage = "auto"
    prefix: str = "POV:"
    start: float = 0.35
    end: float | None = None
    segment_seconds: float = 5.2
    stickers: list[str] = Field(default_factory=list)
    output_path: str | None = None

    @field_validator("count")
    @classmethod
    def _count(cls, value: int) -> int:
        if not 1 <= value <= 5:
            raise ValueError("count must be in [1, 5]")
        return value

    @field_validator("start", "segment_seconds")
    @classmethod
    def _positive(cls, value: float) -> float:
        if value < 0:
            raise ValueError("start/segment_seconds must be non-negative")
        return value
