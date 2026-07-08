"""Shared time-range type for transcript-independent triggers.

Several post modules (effects, cta_overlay) can fire either off transcript
words OR off explicit wall-clock second ranges supplied by the user (e.g. the
operator says "flash at 0.00–0.02s"). This is the latter: a closed ``[start,
end]`` interval in seconds. Lives here rather than inside one module so both
import it without cross-module coupling — mirroring ``video_input.py``.
"""

from __future__ import annotations

from pydantic import BaseModel, model_validator


class TimeRange(BaseModel):
    """A closed ``[start, end]`` interval in seconds (wall-clock on the video)."""

    start: float
    end: float

    @model_validator(mode="after")
    def _ordered_non_negative(self) -> "TimeRange":
        if self.start < 0:
            raise ValueError("TimeRange.start must be non-negative")
        if self.end <= self.start:
            raise ValueError(
                f"TimeRange.end ({self.end}) must be greater than start ({self.start})"
            )
        return self

    @property
    def start_ms(self) -> int:
        return round(self.start * 1000)

    @property
    def end_ms(self) -> int:
        return round(self.end * 1000)
