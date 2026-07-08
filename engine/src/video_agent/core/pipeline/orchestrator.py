"""The orchestrator: run a list of (module, cfg) steps over a MediaContext.

Responsibilities, and nothing more:
  1. resolve each step's module from the registry
  2. enforce ``requires`` (fail fast with an attributable error)
  3. run ``validate`` then ``run``
  4. persist the context to ``<workdir>/project.json`` after every step

That last point is what makes runs resumable and debuggable.
"""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.pipeline.errors import (
    UnsatisfiedRequirementError,
    ValidationFailedError,
)
from src.video_agent.core.pipeline.registry import ModuleRegistry

PROJECT_FILE = "project.json"

Step = tuple[str, BaseModel | None]


class Pipeline:
    def __init__(self, registry: ModuleRegistry, workdir: str | Path) -> None:
        self.registry = registry
        self.workdir = Path(workdir)

    def run(self, ctx: MediaContext, steps: list[Step]) -> MediaContext:
        self.workdir.mkdir(parents=True, exist_ok=True)
        for name, cfg in steps:
            module = self.registry.get(name)

            missing = [r for r in module.requires if not ctx.satisfied(r)]
            if missing:
                raise UnsatisfiedRequirementError(name, missing)

            issues = module.validate(ctx, cfg)
            if issues:
                raise ValidationFailedError(name, issues)

            ctx = module.run(ctx, cfg)
            self._persist(ctx)
        return ctx

    def _persist(self, ctx: MediaContext) -> Path:
        path = self.workdir / PROJECT_FILE
        path.write_text(ctx.model_dump_json(indent=2), encoding="utf-8")
        return path

    def resume(self) -> MediaContext:
        """Reload the last persisted context from ``<workdir>/project.json``."""
        path = self.workdir / PROJECT_FILE
        if not path.exists():
            raise FileNotFoundError(f"no {PROJECT_FILE} in {self.workdir}")
        return MediaContext.model_validate_json(path.read_text(encoding="utf-8"))
