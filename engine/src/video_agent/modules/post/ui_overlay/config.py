"""Timeline-driven UI/sticker overlay configuration."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

OverlayKind = Literal["label", "badge", "card", "sticker"]
OverlayPosition = Literal[
    "top_left",
    "top",
    "top_right",
    "center",
    "bottom_left",
    "bottom",
    "bottom_right",
]


class UiOverlayItem(BaseModel):
    text: str
    start: float = 0.0
    end: float | None = None
    kind: OverlayKind = "label"
    position: OverlayPosition = "top"
    icon: str | None = None
    accent_color: str = "#FF3B30"
    background_color: str = "rgba(255,255,255,0.82)"
    text_color: str = "#111111"

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("overlay text must not be empty")
        return value[:140]

    @field_validator("start")
    @classmethod
    def _start(cls, value: float) -> float:
        if value < 0:
            raise ValueError("start must be non-negative")
        return value

    @model_validator(mode="after")
    def _valid_time(self) -> "UiOverlayItem":
        if self.end is not None and self.end <= self.start:
            raise ValueError("end must be greater than start")
        return self


class UiOverlayConfig(BaseModel):
    overlays: list[UiOverlayItem] = Field(default_factory=list)
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @model_validator(mode="after")
    def _has_items(self) -> "UiOverlayConfig":
        if not self.overlays:
            raise ValueError("at least one UI overlay is required")
        return self

    @field_validator("crf")
    @classmethod
    def _crf(cls, value: int) -> int:
        if not 0 <= value <= 51:
            raise ValueError("crf must be in [0, 51]")
        return value
