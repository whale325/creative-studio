"""Tiny, dependency-free loader for ``config/.env`` (secrets).

Real process env always wins (``setdefault``), so an explicitly exported var is
never overridden by the file. The .env file is gitignored — never committed.
"""

from __future__ import annotations

import os
from pathlib import Path

_DEFAULT = Path(__file__).resolve().parents[2] / "config" / ".env"


def load_env(path: str | Path | None = None) -> bool:
    """Load ``KEY=value`` lines from config/.env into os.environ. Returns
    whether the file existed."""
    path = Path(path) if path else _DEFAULT
    if not path.exists():
        return False
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))
    return True
