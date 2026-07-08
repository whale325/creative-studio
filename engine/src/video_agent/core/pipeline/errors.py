"""Pipeline error taxonomy.

All raised before/around module execution so failures are explicit and
attributable to a named module rather than surfacing as random AttributeErrors.
"""

from __future__ import annotations


class PipelineError(Exception):
    """Base for all orchestration failures."""


class DuplicateModuleError(PipelineError):
    """A module name was registered twice."""


class ModuleNotFoundError(PipelineError):
    """A step referenced a module name that is not registered."""


class UnsatisfiedRequirementError(PipelineError):
    """A module's ``requires`` were not met by the context when it was reached."""

    def __init__(self, module: str, missing: list[str]) -> None:
        self.module = module
        self.missing = missing
        super().__init__(
            f"module '{module}' is missing required inputs: {', '.join(missing)}"
        )


class ValidationFailedError(PipelineError):
    """A module's ``validate()`` returned blocking issues."""

    def __init__(self, module: str, issues: list[str]) -> None:
        self.module = module
        self.issues = issues
        super().__init__(
            f"module '{module}' failed validation: {'; '.join(issues)}"
        )
