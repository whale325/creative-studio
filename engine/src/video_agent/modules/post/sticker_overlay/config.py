"""Configuration for asset-based sticker overlays."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

StickerGridPosition = Literal[
    "top_left",
    "top_center",
    "top_right",
    "middle_left",
    "center",
    "middle_right",
    "bottom_left",
    "bottom_center",
    "bottom_right",
]


class StickerOverlayItem(BaseModel):
    asset_path: str
    start: float = 0.0
    end: float | None = 3.0
    grid_position: StickerGridPosition = "top_right"
    width_ratio: float = 1 / 3
    height_ratio: float = 1 / 3
    opacity: float = 1.0
    rotation_deg: float = 0.0
    label: str | None = None

    @field_validator("asset_path")
    @classmethod
    def _asset_path(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("sticker asset_path must not be empty")
        return value

    @field_validator("start")
    @classmethod
    def _start(cls, value: float) -> float:
        if value < 0:
            raise ValueError("start must be non-negative")
        return value

    @field_validator("width_ratio", "height_ratio")
    @classmethod
    def _ratio(cls, value: float) -> float:
        if not 0.02 <= value <= 1:
            raise ValueError("ratio must be in [0.02, 1]")
        return value

    @field_validator("opacity")
    @classmethod
    def _opacity(cls, value: float) -> float:
        if not 0 <= value <= 1:
            raise ValueError("opacity must be in [0, 1]")
        return value

    @model_validator(mode="after")
    def _valid_time(self) -> "StickerOverlayItem":
        if self.end is not None and self.end <= self.start:
            raise ValueError("end must be greater than start")
        return self


class StickerOverlayConfig(BaseModel):
    stickers: list[StickerOverlayItem] = Field(default_factory=list)
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @model_validator(mode="after")
    def _has_items(self) -> "StickerOverlayConfig":
        if not self.stickers:
            raise ValueError("at least one sticker is required")
        return self

    @field_validator("crf")
    @classmethod
    def _crf(cls, value: int) -> int:
        if not 0 <= value <= 51:
            raise ValueError("crf must be in [0, 51]")
        return value
