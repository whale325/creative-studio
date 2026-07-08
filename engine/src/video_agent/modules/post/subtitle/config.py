"""Subtitle module configuration.

The 8 target styles are declared here as the public API. For the minimal closed
loop only ``highlight`` is rendered end-to-end; the rest are wired in Phase 3
via the style registry (Reveal × Emphasis × Decoration).
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

# Public preset names (Phase 3 fills in the renderers for the not-yet-live ones).
SUPPORTED_STYLES = (
    "karaoke",
    "word_by_word",
    "highlight",
    "typewriter",
    "outline_shadow",
    "pop_on",
    "gradient",
    "neon_glow",
    "viral_highlight",
    "word_pop_highlight",
    "drop_highlight",
    "glitch_text",  # 故障风：活动词 RGB 通道分离 + 抖动
    "plain",  # 普通字幕：整行白字，无逐词高亮
)

# Named vertical positions for the caption block.
SUBTITLE_POSITIONS = ("bottom", "center", "top", "three_fifths", "four_fifths")

_HEX6_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")

# Styles whose Remotion renderer is live. All 8 presets are implemented as
# combinations of orthogonal axes (Reveal × Emphasis × Decoration) — see
# remotion-composer/src/caption/presets.ts.
LIVE_STYLES = SUPPORTED_STYLES


class SubtitleConfig(BaseModel):
    style: str = "highlight"
    font_size: int = 52
    # Ratio-based sizing used by reference-image style transfer. When present,
    # this wins over the fixed px value so different output resolutions keep the
    # same visual proportion.
    font_size_ratio: float | None = None
    font_family: str = '"Arial Rounded MT Bold", "Nunito Sans Black", "Arial Black", "Helvetica Neue", Arial, sans-serif'
    color: str = "#FFFFFF"
    highlight_color: str = "#39FF5A"
    words_per_page: int = 4
    max_lines: int = 2
    max_chars_per_line: int | None = None
    uppercase: bool = False
    pov_text: str | None = None
    language: str | None = None
    whisper_model: str = "base"
    output_path: str | None = None
    # Caption sits above the reserved bottom zone (~440px) so it never collides
    # with the platform caption bar / CTA / progress bar.
    caption_bottom_px: int = 460
    # Top FOV hook rendering (content comes from ctx.hook).
    hook_font_size: int = 84
    hook_color: str = "#FDE047"
    hook_top_px: int = 230
    # Text stroke / 描边. ``stroke_width`` is in px; ``None`` keeps each style's
    # built-in default (e.g. the 7px black outline). Set to 0 to remove the
    # stroke, or e.g. 40 for the heavy black 描边 the operator asks for.
    stroke_color: str = "#000000"
    stroke_width: int | None = None
    stroke_width_ratio: float | None = None
    # 黑底色块 (bg box). When ``bg_box`` is true a solid/semi background block is
    # drawn behind the caption text — combine with a pink ``color`` for 黑底粉字.
    bg_box: bool = False
    bg_caption_color: str = "#000000"  # 背景块色 (默认黑); must be 6-digit hex
    # 命名竖向位置 — "bottom" keeps the legacy ``caption_bottom_px`` behaviour.
    position: Literal["bottom", "center", "top", "three_fifths", "four_fifths"] = "bottom"
    # Direct vertical ratio from top, produced by reference-image recognition.
    # When present, it wins over the named position.
    position_ratio: float | None = None
    # Only render captions inside these speech/video windows. Useful for
    # landing-page/CTA endings where captions should stop automatically.
    caption_windows: list["SubtitleCaptionWindow"] = Field(default_factory=list)
    # Time-scoped vertical avoidance zones. Example: when a bottom PIP/person
    # sticker is present for 0-6s, raise captions just above it, then return to
    # the normal bottom anchor once the region ends.
    avoid_regions: list["SubtitleAvoidRegion"] = Field(default_factory=list)

    @field_validator("bg_caption_color")
    @classmethod
    def _validate_bg_caption_color(cls, v: str) -> str:
        if not _HEX6_RE.match(v):
            raise ValueError(f"bg_caption_color must be a 6-digit hex like #000000, got {v!r}")
        return v


class SubtitleAvoidRegion(BaseModel):
    start: float = 0.0
    end: float | None = None
    position_ratio: float = 0.42

    @field_validator("position_ratio")
    @classmethod
    def _validate_position_ratio(cls, v: float) -> float:
        if not 0.05 <= v <= 0.95:
            raise ValueError("position_ratio must be between 0.05 and 0.95")
        return v


class SubtitleCaptionWindow(BaseModel):
    start: float = 0.0
    end: float | None = None

    @field_validator("start")
    @classmethod
    def _validate_start(cls, v: float) -> float:
        if v < 0:
            raise ValueError("caption window start must be non-negative")
        return v

    @field_validator("end")
    @classmethod
    def _validate_end(cls, v: float | None, info) -> float | None:
        start = info.data.get("start", 0.0)
        if v is not None and v <= start:
            raise ValueError("caption window end must be greater than start")
        return v
