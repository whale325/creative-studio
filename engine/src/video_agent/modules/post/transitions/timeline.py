"""Compile transition config into Remotion/SFX events."""

from __future__ import annotations

from pydantic import BaseModel

from src.video_agent.modules.post.transitions.config import TransitionConfig


class TransitionEvent(BaseModel):
    transition: str
    start_ms: int
    end_ms: int
    intensity: float
    direction: str
    sfx: str | None = None
    sfx_volume: float = 0.75


def compile_transition_timeline(cfg: TransitionConfig) -> list[TransitionEvent]:
    events = [
        TransitionEvent(
            transition=t.transition,
            start_ms=round(t.at * 1000),
            end_ms=round(t.at * 1000) + t.duration_ms,
            intensity=t.intensity,
            direction=t.direction,
            sfx=t.sfx,
            sfx_volume=t.sfx_volume,
        )
        for t in cfg.transitions
    ]
    events.sort(key=lambda e: (e.start_ms, e.transition))
    return events

