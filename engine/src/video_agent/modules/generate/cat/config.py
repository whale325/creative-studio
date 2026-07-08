"""CAT script generation config.

CAT is treated here as a short-form conversion talk track: a compact script
that can drive a narrated video or ad-read. The module keeps the generation
surface provider-agnostic so an LLM adapter can be plugged in later.
"""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator


class CatScriptSection(BaseModel):
    label: str
    text: str


class CatScriptConfig(BaseModel):
    topic: str
    audience: str = "general viewers"
    goal: str = "drive action"
    product: str | None = None
    pain_points: list[str] = Field(default_factory=list)
    selling_points: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    tone: str = "direct"
    language: str = "zh"
    duration_seconds: int = 45
    call_to_action: str = "关注我，获取完整方案"
    output_path: str | None = None
    custom_sections: list[CatScriptSection] = Field(default_factory=list)

    @field_validator("topic")
    @classmethod
    def _topic_required(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("topic must not be empty")
        return v.strip()

    @field_validator("duration_seconds")
    @classmethod
    def _duration_range(cls, v: int) -> int:
        if not 10 <= v <= 300:
            raise ValueError("duration_seconds must be in [10, 300]")
        return v

