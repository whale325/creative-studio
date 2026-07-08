"""Licensed local SFX and BGM mix config."""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator


DEFAULT_SFX_DIRS: list[str] = []
DEFAULT_BGM_DIRS: list[str] = []


class AudioCue(BaseModel):
    at: float
    name: str | None = None
    asset_path: str | None = None
    volume: float = 0.55
    duration: float | None = None
    label: str | None = None
    license: str = "user_provided"

    @field_validator("at")
    @classmethod
    def _at(cls, v: float) -> float:
        if v < 0:
            raise ValueError("at must be non-negative")
        return v

    @field_validator("volume")
    @classmethod
    def _volume(cls, v: float) -> float:
        if not 0 <= v <= 2:
            raise ValueError("volume must be in [0, 2]")
        return v

    @field_validator("duration")
    @classmethod
    def _duration(cls, v: float | None) -> float | None:
        if v is not None and v <= 0:
            raise ValueError("duration must be positive")
        return v


class BgmTrack(BaseModel):
    name: str | None = None
    asset_path: str | None = None
    start: float = 0.0
    end: float | None = None
    volume: float = 0.16
    fade_in: float = 0.8
    fade_out: float = 1.0
    loop: bool = True
    duck_against_original: bool = True
    label: str | None = None
    license: str = "user_provided"

    @field_validator("start")
    @classmethod
    def _start(cls, v: float) -> float:
        if v < 0:
            raise ValueError("start must be non-negative")
        return v

    @field_validator("end")
    @classmethod
    def _end(cls, v: float | None, info) -> float | None:
        start = info.data.get("start", 0.0)
        if v is not None and v <= start:
            raise ValueError("end must be greater than start")
        return v

    @field_validator("volume")
    @classmethod
    def _volume(cls, v: float) -> float:
        if not 0 <= v <= 1:
            raise ValueError("volume must be in [0, 1]")
        return v


class AudioMixConfig(BaseModel):
    sfx: list[AudioCue] = Field(default_factory=list)
    bgm: BgmTrack | None = None
    sfx_library_dirs: list[str] = Field(default_factory=lambda: DEFAULT_SFX_DIRS.copy())
    bgm_library_dirs: list[str] = Field(default_factory=lambda: DEFAULT_BGM_DIRS.copy())
    input_artifact_type: str | None = None
    original_volume: float = 1.0
    output_path: str | None = None

    @field_validator("original_volume")
    @classmethod
    def _original_volume(cls, v: float) -> float:
        if not 0 <= v <= 2:
            raise ValueError("original_volume must be in [0, 2]")
        return v

    @field_validator("sfx_library_dirs", "bgm_library_dirs")
    @classmethod
    def _dirs(cls, v: list[str]) -> list[str]:
        return [item.strip() for item in v if item.strip()]

    @field_validator("sfx")
    @classmethod
    def _cue_has_source(cls, v: list[AudioCue]) -> list[AudioCue]:
        for cue in v:
            if not cue.asset_path and not cue.name:
                raise ValueError("each sfx cue needs either asset_path or name")
        return v
