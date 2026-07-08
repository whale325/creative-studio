"""Transition module config.

The public API accepts both stable English keys and the Chinese labels the
editor/user naturally names.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

SUPPORTED_TRANSITIONS = (
    "flash_black_ii",
    "flash_black",
    "flash_white",
    "push_ii",
    "push",
    "zoom_out",
    "before_after_ii",
    "wipe",
    "dissolve",
    "slide",
)

TRANSITION_ALIASES = {
    "闪黑II": "flash_black_ii",
    "闪黑": "flash_black",
    "闪白": "flash_white",
    "推进II": "push_ii",
    "推进": "push",
    "拉远": "zoom_out",
    "前后对比II": "before_after_ii",
    "划像": "wipe",
    "擦除": "wipe",
    "溶解": "dissolve",
    "淡入淡出": "dissolve",
    "渐隐": "dissolve",
    "滑动": "slide",
    "滑入": "slide",
}

SUPPORTED_SFX = (
    "ding",
    "swish_swish",
    "woosh",
    "swish",
    "dagger",
    "slash",
)

SFX_ALIASES = {
    "叮": "ding",
    "嗖嗖": "swish_swish",
    "Woosh": "woosh",
    "woosh": "woosh",
    "嗖": "swish",
    "匕首": "dagger",
    "唰": "slash",
}

Direction = Literal["left", "right", "up", "down"]


class TransitionSpec(BaseModel):
    at: float
    transition: str
    duration_ms: int = 420
    intensity: float = 0.75
    direction: Direction = "left"
    sfx: str | None = None
    sfx_volume: float = 0.75

    @field_validator("at")
    @classmethod
    def _non_negative_at(cls, v: float) -> float:
        if v < 0:
            raise ValueError("at must be non-negative seconds")
        return v

    @field_validator("transition")
    @classmethod
    def _known_transition(cls, v: str) -> str:
        key = TRANSITION_ALIASES.get(v, v)
        if key not in SUPPORTED_TRANSITIONS:
            raise ValueError(
                f"unknown transition {v!r}; supported: {', '.join(SUPPORTED_TRANSITIONS)}"
            )
        return key

    @field_validator("sfx")
    @classmethod
    def _known_sfx(cls, v: str | None) -> str | None:
        if v is None:
            return None
        key = SFX_ALIASES.get(v, v)
        if key not in SUPPORTED_SFX:
            raise ValueError(f"unknown sfx {v!r}; supported: {', '.join(SUPPORTED_SFX)}")
        return key

    @field_validator("duration_ms")
    @classmethod
    def _positive_duration(cls, v: int) -> int:
        if v <= 0:
            raise ValueError("duration_ms must be positive")
        return v

    @field_validator("intensity", "sfx_volume")
    @classmethod
    def _ratio(cls, v: float) -> float:
        if not 0 <= v <= 1:
            raise ValueError("intensity and sfx_volume must be in [0, 1]")
        return v


class TransitionConfig(BaseModel):
    transitions: list[TransitionSpec] = Field(default_factory=list)
    input_artifact_type: str | None = None
    output_path: str | None = None
    crf: int = 18
    generated_sfx_fallback: bool = True

    @field_validator("transitions")
    @classmethod
    def _has_transitions(cls, v: list[TransitionSpec]) -> list[TransitionSpec]:
        if not v:
            raise ValueError("at least one transition is required")
        return v

    @field_validator("crf")
    @classmethod
    def _crf(cls, v: int) -> int:
        if not 0 <= v <= 51:
            raise ValueError("crf must be in [0, 51]")
        return v
