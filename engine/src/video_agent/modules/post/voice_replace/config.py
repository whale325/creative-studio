"""Word replacement + voice-clone pipeline config."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator


class ReplacementRule(BaseModel):
    source: str
    target: str
    case_sensitive: bool = False
    whole_word: bool = True

    @field_validator("source", "target")
    @classmethod
    def _not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("replacement terms must not be empty")
        return v.strip()


class VoiceReplaceConfig(BaseModel):
    replacements: list[ReplacementRule] = Field(default_factory=list)
    input_artifact_type: str | None = None
    reference_audio: str | None = None
    synthesize: bool = False
    splice: bool = False
    output_plan_path: str | None = None
    output_audio_dir: str | None = None
    output_video_path: str | None = None
    provider: str = "adapter"
    provider_url: str | None = None
    provider_api_key: str | None = None
    voice_id: str | None = None
    model_id: str = "eleven_multilingual_v2"
    output_format: str = "mp3_44100_128"
    stability: float = 0.45
    similarity_boost: float = 0.85
    style: float = 0.2
    use_speaker_boost: bool = True
    speed: float | None = None
    language: str | None = None
    mute_padding_ms: int = 0
    pre_mute_padding_ms: int | None = None
    post_mute_padding_ms: int | None = None
    duck_start_offset_ms: int = 0
    duck_start_offset_mode: Literal["always", "auto", "never"] = "always"
    duck_sentence_pause_threshold_s: float = 0.18
    fit_to_window: bool = True
    replacement_timing_mode: Literal["source_speech_rate", "source_window"] = "source_speech_rate"
    replacement_window_padding_ms: int = 0
    min_replacement_window_ms: int = 0
    duck_volume: float = 0.0
    replacement_gain: float = 1.0
    video_timewarp: bool = False
    audio_mix_mode: Literal["original", "stems"] = "original"
    separate_audio: bool = False
    separation_provider: Literal["demucs"] = "demucs"
    stems_dir: str | None = None
    vocal_stem_path: str | None = None
    background_stem_path: str | None = None
    reference_start: float | None = None
    reference_end: float | None = None

    @field_validator("replacements")
    @classmethod
    def _has_rules(cls, v: list[ReplacementRule]) -> list[ReplacementRule]:
        if not v:
            raise ValueError("at least one replacement rule is required")
        return v

    @field_validator(
        "mute_padding_ms",
        "pre_mute_padding_ms",
        "post_mute_padding_ms",
        "duck_start_offset_ms",
    )
    @classmethod
    def _non_negative_padding(cls, v: int | None) -> int | None:
        if v is not None and v < 0:
            raise ValueError("voice mute padding values must be non-negative")
        return v

    @field_validator("replacement_window_padding_ms", "min_replacement_window_ms")
    @classmethod
    def _non_negative_window(cls, v: int) -> int:
        if v < 0:
            raise ValueError("replacement window values must be non-negative")
        return v

    @field_validator("stability", "similarity_boost", "style")
    @classmethod
    def _ratio(cls, v: float) -> float:
        if not 0 <= v <= 1:
            raise ValueError("voice settings must be in [0, 1]")
        return v

    @field_validator("duck_volume")
    @classmethod
    def _duck_volume(cls, v: float) -> float:
        if not 0 <= v <= 1:
            raise ValueError("duck_volume must be in [0, 1]")
        return v

    @field_validator("replacement_gain")
    @classmethod
    def _replacement_gain(cls, v: float) -> float:
        if not 0 <= v <= 4:
            raise ValueError("replacement_gain must be in [0, 4]")
        return v

    @field_validator("duck_sentence_pause_threshold_s")
    @classmethod
    def _pause_threshold(cls, v: float) -> float:
        if v < 0:
            raise ValueError("duck sentence pause threshold must be non-negative")
        return v

    @field_validator("speed")
    @classmethod
    def _speed_range(cls, v: float | None) -> float | None:
        if v is not None and not 0.7 <= v <= 1.2:
            raise ValueError("speed must be in [0.7, 1.2]")
        return v
