"""PiP overlay config."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

Position = Literal[
    "top_left",
    "top_right",
    "top_center",
    "bottom_left",
    "bottom_right",
    "bottom_center",
    "center",
]

MaskMode = Literal["rect", "person_cutout", "feathered_rect", "chroma_key", "large_window"]


class BBox(BaseModel):
    """Normalized target box on the base video canvas."""

    x: float
    y: float
    width: float
    height: float

    @field_validator("x", "y", "width", "height")
    @classmethod
    def _unit(cls, v: float) -> float:
        if not 0.0 <= v <= 1.0:
            raise ValueError("bbox values must be in [0, 1]")
        return v

    @model_validator(mode="after")
    def _visible(self) -> "BBox":
        if self.width <= 0 or self.height <= 0:
            raise ValueError("bbox width/height must be positive")
        if self.x + self.width > 1.001 or self.y + self.height > 1.001:
            raise ValueError("bbox must stay within the canvas")
        return self


class ChromaKey(BaseModel):
    """Green/blue-screen keying for the PiP clip (抠像).

    ``color`` is the key colour as a hex string (``#00FF00`` green by default).
    ``similarity`` (0–1) widens the keyed colour range; ``blend`` (0–1) softens
    the cut edge. Maps directly to ffmpeg's ``chromakey`` filter.
    """

    color: str = "#00FF00"
    similarity: float = 0.30
    blend: float = 0.10

    @field_validator("color")
    @classmethod
    def _hex(cls, v: str) -> str:
        s = v.strip().lstrip("#")
        if len(s) != 6 or any(c not in "0123456789abcdefABCDEF" for c in s):
            raise ValueError(f"chroma key color must be a 6-digit hex, got {v!r}")
        return f"#{s.upper()}"

    @field_validator("similarity", "blend")
    @classmethod
    def _unit(cls, v: float) -> float:
        if not 0.0 <= v <= 1.0:
            raise ValueError("similarity/blend must be in [0, 1]")
        return v


class PipSpec(BaseModel):
    video_path: str
    start: float = 3.0
    end: float | None = 9.0
    position: Position = "bottom_left"
    width_ratio: float = 0.32
    height_ratio: float | None = None
    bbox: BBox | None = None
    mask_mode: MaskMode = "rect"
    corner_radius_ratio: float = 0.0
    feather_ratio: float = 0.0
    opacity: float = 1.0
    matting_crop_bottom_ratio: float = 0.0
    margin: int = 36
    volume: float = 0.0
    #: AI person matting for non-green-screen portrait clips. When enabled the
    #: PiP clip is preprocessed into an alpha video before compositing.
    person_matting: bool = False
    #: When set, key out this colour from the PiP clip before compositing — i.e.
    #: green-screen 抠像 so only the foreground subject overlays the base video.
    chroma_key: ChromaKey | None = None

    @model_validator(mode="after")
    def _viral_person_defaults(self) -> "PipSpec":
        if self.mask_mode == "person_cutout":
            self.person_matting = True
        if self.mask_mode == "chroma_key" and self.chroma_key is None:
            self.chroma_key = ChromaKey()
        if self.bbox is not None:
            self.width_ratio = self.bbox.width
            self.height_ratio = self.bbox.height
            self.margin = 0
        if self.person_matting:
            if self.width_ratio == 0.32:
                self.width_ratio = 0.62
            if self.margin == 36:
                self.margin = 0
            if self.matting_crop_bottom_ratio == 0.0:
                self.matting_crop_bottom_ratio = 0.22
        return self

    @field_validator("video_path")
    @classmethod
    def _path(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("video_path must not be empty")
        return v.strip()

    @field_validator("start")
    @classmethod
    def _non_negative_start(cls, v: float) -> float:
        if v < 0:
            raise ValueError("start must be non-negative")
        return v

    @field_validator("width_ratio")
    @classmethod
    def _ratio(cls, v: float) -> float:
        if not 0 < v <= 1:
            raise ValueError("width_ratio must be in (0, 1]")
        return v

    @field_validator("height_ratio")
    @classmethod
    def _height_ratio(cls, v: float | None) -> float | None:
        if v is not None and not 0 < v <= 1:
            raise ValueError("height_ratio must be in (0, 1]")
        return v

    @field_validator("corner_radius_ratio", "feather_ratio")
    @classmethod
    def _style_ratio(cls, v: float) -> float:
        if not 0 <= v <= 0.2:
            raise ValueError("style ratios must be in [0, 0.2]")
        return v

    @field_validator("matting_crop_bottom_ratio")
    @classmethod
    def _crop_ratio(cls, v: float) -> float:
        if not 0 <= v <= 0.45:
            raise ValueError("matting_crop_bottom_ratio must be in [0, 0.45]")
        return v

    @field_validator("opacity")
    @classmethod
    def _opacity(cls, v: float) -> float:
        if not 0 <= v <= 1:
            raise ValueError("opacity must be in [0, 1]")
        return v

    @field_validator("volume")
    @classmethod
    def _volume(cls, v: float) -> float:
        if not 0 <= v <= 1:
            raise ValueError("volume must be in [0, 1]")
        return v


class PipOverlayConfig(BaseModel):
    overlays: list[PipSpec] = Field(default_factory=list)
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18

    @field_validator("overlays")
    @classmethod
    def _has_overlays(cls, v: list[PipSpec]) -> list[PipSpec]:
        if not v:
            raise ValueError("at least one PiP overlay is required")
        return v
