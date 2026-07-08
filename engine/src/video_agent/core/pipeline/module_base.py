"""The contract every module implements.

This single abstraction is what keeps the platform modular: the orchestrator
only knows ``ModuleBase``; it never imports a concrete module. Adding a module
(subtitle, tts, transition, ...) means implementing this and registering it —
the orchestrator does not change.
"""

from __future__ import annotations

from abc import ABC, abstractmethod

from pydantic import BaseModel

from src.video_agent.core.context.media_context import MediaContext


class ModuleBase(ABC):
    #: Unique module name, used as the registry key and step reference.
    name: str = ""
    #: Context requirements (field keys or artifact types) needed before ``run``.
    requires: list[str] = []
    #: Artifact types / context fields this module produces (declarative).
    produces: list[str] = []

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        """Cheap pre-flight checks. Return blocking issues (empty == ok).

        Runs before ``run`` so we fail fast (and before spending money on
        external renders / API calls). Default: no extra checks.
        """
        return []

    @abstractmethod
    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        """Read ``ctx`` → do work → write artifact(s) → return updated ``ctx``."""
        raise NotImplementedError
