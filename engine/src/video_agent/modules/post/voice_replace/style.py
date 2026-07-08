"""Voice replacement style presets and lightweight selection rules."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from src.video_agent.core.context.media_context import Transcript


VoiceTone = Literal["bright"]
SpeakerGender = Literal["auto", "male", "female", "unknown"]
VideoStyle = Literal[
    "auto",
    "news",
    "ad",
    "crime",
    "urgent",
    "friendly",
    "serious",
]


class VoiceStylePreset(BaseModel):
    name: VoiceTone
    description: str
    stability: float
    similarity_boost: float
    style: float
    use_speaker_boost: bool = True
    gap_duration_s: float = 0.73
    replacement_trim_s: float = 0.68
    fade_in_s: float = 0.01
    fade_out_start_s: float = 0.62
    fade_out_s: float = 0.055

    @field_validator(
        "stability",
        "similarity_boost",
        "style",
        "gap_duration_s",
        "replacement_trim_s",
        "fade_in_s",
        "fade_out_start_s",
        "fade_out_s",
    )
    @classmethod
    def _non_negative(cls, value: float) -> float:
        if value < 0:
            raise ValueError("voice style numeric values must be non-negative")
        return value


VOICE_STYLE_PRESETS: dict[str, VoiceStylePreset] = {
    "bright": VoiceStylePreset(
        name="bright",
        description="Lighter, ad-friendly, more lively delivery.",
        stability=0.30,
        similarity_boost=0.95,
        style=0.48,
    ),
}


class VoiceProfile(BaseModel):
    name: str
    gender: SpeakerGender = "unknown"
    voice_id: str
    notes: str = ""

    @field_validator("name", "voice_id")
    @classmethod
    def _not_empty(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("voice profile fields must not be empty")
        return value.strip()


class VoiceStyleDecision(BaseModel):
    tone: VoiceTone
    preset: VoiceStylePreset
    reason: str
    voice_profile: VoiceProfile | None = None
    words_per_minute: float | None = None


class VoiceStyleSelectorConfig(BaseModel):
    video_style: VideoStyle = "auto"
    speaker_gender: SpeakerGender = "auto"
    preferred_tone: VoiceTone | None = None
    voice_profiles: list[VoiceProfile] = Field(default_factory=list)


def estimate_words_per_minute(transcript: Transcript | None) -> float | None:
    if transcript is None or not transcript.words:
        return None
    start = transcript.words[0].start
    end = transcript.words[-1].end
    minutes = max((end - start) / 60, 0.001)
    return len(transcript.words) / minutes


def choose_voice_style(
    transcript: Transcript | None,
    cfg: VoiceStyleSelectorConfig,
) -> VoiceStyleDecision:
    wpm = estimate_words_per_minute(transcript)
    tone: VoiceTone = "bright"
    reason = "bright is the only enabled commercial voice replacement preset"

    profile = _select_profile(cfg.voice_profiles, cfg.speaker_gender)
    return VoiceStyleDecision(
        tone=tone,
        preset=VOICE_STYLE_PRESETS[tone],
        reason=reason,
        voice_profile=profile,
        words_per_minute=wpm,
    )


def _select_profile(
    profiles: list[VoiceProfile],
    gender: SpeakerGender,
) -> VoiceProfile | None:
    if not profiles:
        return None
    if gender != "auto":
        for profile in profiles:
            if profile.gender == gender:
                return profile
    return profiles[0]
