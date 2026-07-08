"""Effects module configuration.

Two-layer parameter design (matches subtitle's preset philosophy):

* ``SUPPORTED_EFFECTS`` — fixed preset names. Each name is mapped to renderer
  parameters on the Remotion side via ``remotion-composer/src/effects/presets.ts``.
* ``intensity`` (0.0–1.0) — the single user-facing knob per trigger; renderer
  presets interpret it (shake → amplitude, chroma → pixel offset, etc.).

Triggers describe *when* an effect fires. Four matcher kinds are supported,
all evaluated against the transcript words on the context:

* ``words``           — exact-match list (case-insensitive)
* ``punctuation``     — last char of the word token is in the given set
* ``emphasis``        — word.emphasis is True (consumed; produced elsewhere)
* ``every_n_words``   — fires every Nth word for rhythm

Triggers are independent; if multiple match the same word both events fire.
Conflict resolution between simultaneous effects happens at render time, not
here — config stays declarative.
"""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator

from src.video_agent.modules.post.timerange import TimeRange

# Preset names. Adding one requires (a) appending here, (b) defining its
# parameter mapping in remotion-composer/src/effects/presets.ts. A parity test
# (added in Phase 2) will guard this dual registry.
SUPPORTED_EFFECTS = (
    "flash",
    "shake",
    "zoom_punch",
    "zoom",
    "flicker",
    "blur_pulse",
    "vignette_pulse",
    "chroma_glitch",
    "crt_scanline",
    "glitch",
    "film_grain",
)

# Effects whose Remotion renderer is live.
LIVE_EFFECTS: tuple[str, ...] = SUPPORTED_EFFECTS


class TriggerMatch(BaseModel):
    """One side of a trigger: under what conditions a word lights this effect.

    All present fields are OR-combined (any match fires). Leaving a field unset
    means "this dimension doesn't constrain". An empty TriggerMatch matches
    nothing — validated against at the TriggerSpec level.

    ``time_ranges`` is the transcript-independent dimension: the effect fires on
    the given wall-clock second intervals regardless of speech. This is what the
    operator means by "flash at 0.00–0.02s" and is the only dimension that works
    when there is no transcript at all.
    """

    words: list[str] = Field(default_factory=list)
    punctuation: list[str] = Field(default_factory=list)
    emphasis: bool = False
    every_n_words: int | None = None
    time_ranges: list[TimeRange] = Field(default_factory=list)

    @field_validator("every_n_words")
    @classmethod
    def _positive_n(cls, v: int | None) -> int | None:
        if v is not None and v <= 0:
            raise ValueError("every_n_words must be a positive integer")
        return v

    def is_empty(self) -> bool:
        return (
            not self.words
            and not self.punctuation
            and not self.emphasis
            and self.every_n_words is None
            and not self.time_ranges
        )

    def needs_transcript(self) -> bool:
        """True if any enabled dimension matches against transcript words."""
        return bool(
            self.words or self.punctuation or self.emphasis or self.every_n_words
        )


class TriggerSpec(BaseModel):
    """A single trigger: match condition + which effect to fire."""

    match: TriggerMatch
    effect: str
    intensity: float = 0.6
    #: Override default per-effect duration. ``None`` = use preset default.
    duration_ms: int | None = None

    @field_validator("effect")
    @classmethod
    def _known_effect(cls, v: str) -> str:
        if v not in SUPPORTED_EFFECTS:
            raise ValueError(
                f"unknown effect {v!r}; supported: {', '.join(SUPPORTED_EFFECTS)}"
            )
        return v

    @field_validator("intensity")
    @classmethod
    def _intensity_in_range(cls, v: float) -> float:
        if not 0.0 <= v <= 1.0:
            raise ValueError(f"intensity must be in [0.0, 1.0], got {v}")
        return v

    @field_validator("duration_ms")
    @classmethod
    def _positive_duration(cls, v: int | None) -> int | None:
        if v is not None and v <= 0:
            raise ValueError("duration_ms must be a positive integer")
        return v

    @field_validator("match")
    @classmethod
    def _non_empty_match(cls, v: TriggerMatch) -> TriggerMatch:
        if v.is_empty():
            raise ValueError(
                "trigger match must constrain at least one dimension "
                "(words / punctuation / emphasis / every_n_words / time_ranges)"
            )
        return v


class EffectsConfig(BaseModel):
    """User-facing config for the effects module."""

    triggers: list[TriggerSpec] = Field(default_factory=list)
    input_artifact_type: str | None = None
    #: H.264 quality for the re-encode. Lower = better quality + bigger file.
    crf: int = 18
    #: ffmpeg x264 speed/efficiency preset.
    ffmpeg_preset: str = "medium"
    output_path: str | None = None

    @field_validator("crf")
    @classmethod
    def _crf_range(cls, v: int) -> int:
        if not 0 <= v <= 51:
            raise ValueError(f"crf must be in [0, 51], got {v}")
        return v

    @field_validator("ffmpeg_preset")
    @classmethod
    def _known_preset(cls, v: str) -> str:
        allowed = {
            "ultrafast", "superfast", "veryfast", "faster", "fast",
            "medium", "slow", "slower", "veryslow",
        }
        if v not in allowed:
            raise ValueError(
                f"unknown ffmpeg_preset {v!r}; allowed: {', '.join(sorted(allowed))}"
            )
        return v
