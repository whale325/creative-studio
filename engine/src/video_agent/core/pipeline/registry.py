"""Module registry — name → module instance.

Decoupling point: steps reference modules by string name, so the orchestrator
and callers never need to import concrete module classes.
"""

from __future__ import annotations

from src.video_agent.core.pipeline.errors import DuplicateModuleError, ModuleNotFoundError
from src.video_agent.core.pipeline.module_base import ModuleBase


class ModuleRegistry:
    def __init__(self) -> None:
        self._modules: dict[str, ModuleBase] = {}

    def register(self, module: ModuleBase) -> ModuleBase:
        if not module.name:
            raise ValueError("module.name must be a non-empty string")
        if module.name in self._modules:
            raise DuplicateModuleError(f"module '{module.name}' already registered")
        self._modules[module.name] = module
        return module

    def get(self, name: str) -> ModuleBase:
        try:
            return self._modules[name]
        except KeyError:
            raise ModuleNotFoundError(f"no module registered under '{name}'") from None

    def __contains__(self, name: object) -> bool:
        return name in self._modules

    def names(self) -> list[str]:
        return list(self._modules)
