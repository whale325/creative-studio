"""B-roll visual insertion config."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

Mode = Literal["full_screen", "pip"]
Fit = Literal["cover", "contain"]
Position = Literal["top_left", "top_right", "bottom_left", "bottom_right", "center"]


class BrollSpec(BaseModel):
    asset_path: str
    start: float
    end: float
    mode: Mode = "full_screen"
    fit: Fit = "cover"
    position: Position = "center"
    width_ratio: float = 0.42
    margin: int = 36
    opacity: float = 1.0
    volume: float = 0.0
    label: str | None = None
    license: str = "user_provided"

    @field_validator("asset_path")
    @classmethod
    def _asset_path(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("asset_path must not be empty")
        return v.strip()

    @field_validator("start", "end")
    @classmethod
    def _non_negative_time(cls, v: float) -> float:
        if v < 0:
            raise ValueError("start/end must be non-negative")
        return v

    @field_validator("end")
    @classmethod
    def _positive_window(cls, v: float, info) -> float:
        start = info.data.get("start")
        if start is not None and v <= start:
            raise ValueError("end must be greater than start")
        return v

    @field_validator("width_ratio", "opacity", "volume")
    @classmethod
    def _ratio(cls, v: float) -> float:
        if not 0 <= v <= 1:
            raise ValueError("width_ratio/opacity/volume must be in [0, 1]")
        return v


class BrollOverlayConfig(BaseModel):
    brolls: list[BrollSpec] = Field(default_factory=list)
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @field_validator("brolls")
    @classmethod
    def _has_brolls(cls, v: list[BrollSpec]) -> list[BrollSpec]:
        if not v:
            raise ValueError("at least one B-roll item is required")
        return v

    @field_validator("crf")
    @classmethod
    def _crf(cls, v: int) -> int:
        if not 0 <= v <= 51:
            raise ValueError("crf must be in [0, 51]")
        return v
