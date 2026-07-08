"""POV subtitle overlay config."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

PovPosition = Literal["auto", "top", "middle", "bottom"]
PovSticker = Literal["cry", "thief", "warning", "danger", "awkward_smile"]
PovSource = Literal["config", "generated"]
PovVariant = Literal["bubble", "text_stroke", "white_card"]


class PovScreenLayout(BaseModel):
    occupied_zones: list[Literal["top", "middle", "bottom"]] = Field(
        default_factory=lambda: ["bottom"]
    )
    preferred_order: list[Literal["top", "middle", "bottom"]] = Field(
        default_factory=lambda: ["top", "middle", "bottom"]
    )

    @field_validator("preferred_order")
    @classmethod
    def _valid_order(cls, value: list[str]) -> list[str]:
        if not value:
            raise ValueError("preferred_order must not be empty")
        return value


class PovSpec(BaseModel):
    text: str
    start: float = 0.0
    end: float | None = None
    position: PovPosition = "auto"
    stickers: list[PovSticker] = Field(default_factory=list)

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("POV text must not be empty")
        return value

    @field_validator("start")
    @classmethod
    def _start(cls, value: float) -> float:
        if value < 0:
            raise ValueError("start must be non-negative")
        return value

    @field_validator("end")
    @classmethod
    def _end(cls, value: float | None) -> float | None:
        if value is not None and value <= 0:
            raise ValueError("end must be positive")
        return value


class PovOverlayConfig(BaseModel):
    povs: list[PovSpec] = Field(default_factory=list)
    source: PovSource = "config"
    screen_layout: PovScreenLayout = Field(default_factory=PovScreenLayout)
    variant: PovVariant = "bubble"
    bbox: dict[str, float] | None = None
    font_size_ratio: float | None = None
    color: str = "#000000"
    stroke_color: str = "#000000"
    stroke_width_ratio: float | None = None
    max_width_ratio: float | None = None
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @model_validator(mode="after")
    def _has_povs_or_generated_source(self) -> "PovOverlayConfig":
        if self.source == "config" and not self.povs:
            raise ValueError("at least one POV overlay is required")
        return self

    @field_validator("crf")
    @classmethod
    def _crf(cls, value: int) -> int:
        if not 0 <= value <= 51:
            raise ValueError("crf must be in [0, 51]")
        return value

    @field_validator("font_size_ratio", "stroke_width_ratio", "max_width_ratio")
    @classmethod
    def _ratio(cls, value: float | None) -> float | None:
        if value is None:
            return value
        if value < 0 or value > 1:
            raise ValueError("ratio must be in [0, 1]")
        return value
