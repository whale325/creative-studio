"""The data contract that flows between modules.

A ``MediaContext`` is the single object every module reads from and writes to.
Modules communicate ONLY through this object (plus the artifact files it points
at) — never by importing one another. The orchestrator serialises it to
``project.json`` after every step, which gives us resume + debuggability.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

# Requirement keys that map to first-class context fields rather than artifacts.
# Anything else in a module's ``requires`` is treated as an artifact ``type``.
_FIELD_REQUIREMENTS = {"source_video", "audio", "transcript"}

VIDEO_ARTIFACT_TYPES = (
    "trim_video",
    "audio_mixed_video",
    "cat_video",
    "broll_video",
    "pip_video",
    "pov_video",
    "transitioned_video",
    "effected_video",
    "voice_replaced_video",
    "color_graded_video",
    "stabilized_video",
    "denoised_video",
    "volume_video",
    "filler_removed_video",
    "silence_removed_video",
    "shot_replaced_video",
    "sticker_overlay_video",
    "ui_overlay_video",
    "burned_video",
)


class Word(BaseModel):
    """One word (or CJK character) with second-precision timing.

    ``emphasis`` is a downstream-consumed hint (effects module triggers off it,
    a future emphasis-detector module produces it). Defaults to ``False`` so
    existing transcripts round-trip unchanged.
    """

    word: str
    start: float
    end: float
    emphasis: bool = False


class Transcript(BaseModel):
    """Word-level transcript produced by ``core.transcript``."""

    language: str | None = None
    text: str = ""
    words: list[Word] = Field(default_factory=list)


class Hook(BaseModel):
    """The top FOV hook headline, auto-generated from the video's content.

    ``sticker`` is the optional 图案 that turns a plain FOV hook into a "POV字幕"
    (FOV hook + icon): one of crying / thief / warning / danger / wry_smile.
    """

    text: str
    hook_type: str = "Curiosity"  # Shock / Question / Stat / POV / Curiosity
    sticker: str | None = None
    alternatives: list[str] = Field(default_factory=list)


class TimelineEvent(BaseModel):
    """A placed item on the edit timeline (used by the future edit module)."""

    kind: str
    start: float
    end: float
    data: dict = Field(default_factory=dict)


class Artifact(BaseModel):
    """A file produced by a module, registered back onto the context."""

    type: str
    path: str
    produced_by: str
    meta: dict = Field(default_factory=dict)


class MediaContext(BaseModel):
    """The pipe between modules."""

    project_id: str
    source_video: str | None = None
    audio: str | None = None
    transcript: Transcript | None = None
    hook: Hook | None = None
    timeline: list[TimelineEvent] = Field(default_factory=list)
    artifacts: list[Artifact] = Field(default_factory=list)
    metadata: dict = Field(default_factory=dict)

    def add_artifact(self, artifact: Artifact) -> None:
        self.artifacts.append(artifact)

    def get_artifact(self, type_: str) -> Artifact | None:
        """Latest artifact of a given type, or ``None``."""
        for artifact in reversed(self.artifacts):
            if artifact.type == type_:
                return artifact
        return None

    def get_latest_video_artifact(self, preferred_type: str | None = None) -> Artifact | None:
        """Latest known video artifact, optionally constrained to one type."""
        if preferred_type:
            return self.get_artifact(preferred_type)
        for artifact in reversed(self.artifacts):
            if artifact.type in VIDEO_ARTIFACT_TYPES:
                return artifact
        return None

    def satisfied(self, requirement: str) -> bool:
        """Whether a module ``requires`` entry is met by the current context.

        ``source_video`` / ``audio`` need a non-empty path; ``transcript`` needs
        at least one word; any other key is matched against artifact ``type``.
        """
        if requirement == "source_video":
            return bool(self.source_video)
        if requirement == "audio":
            return bool(self.audio)
        if requirement == "transcript":
            return self.transcript is not None and len(self.transcript.words) > 0
        if requirement == "video_input":
            return self.get_latest_video_artifact() is not None or bool(self.source_video)
        if requirement == "hook":
            return self.hook is not None and bool(self.hook.text)
        return self.get_artifact(requirement) is not None
