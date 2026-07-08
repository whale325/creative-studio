#!/usr/bin/env python3
"""Install the video-agent-cat-voice Codex skill and helper CLI."""

from __future__ import annotations

import argparse
import shutil
import stat
import sys
from pathlib import Path


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[1]


def _copy_skill(src: Path, dest: Path) -> None:
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(src, dest)


def _write_cli(bin_dir: Path, skill_dir: Path) -> Path:
    bin_dir.mkdir(parents=True, exist_ok=True)
    cli_path = bin_dir / "video-agent-cat-voice"
    script_path = skill_dir / "scripts" / "video_agent_cat_voice.py"
    cli_path.write_text(
        "#!/usr/bin/env sh\n"
        f'exec "{sys.executable}" "{script_path}" "$@"\n',
        encoding="utf-8",
    )
    mode = cli_path.stat().st_mode
    cli_path.chmod(mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return cli_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Install the video-agent-cat-voice skill into ~/.codex/skills."
    )
    parser.add_argument(
        "--skills-dir",
        default=str(Path.home() / ".codex" / "skills"),
        help="Destination skills directory.",
    )
    parser.add_argument(
        "--bin-dir",
        default=str(Path.home() / ".codex" / "bin"),
        help="Destination directory for the helper CLI.",
    )
    args = parser.parse_args(argv)

    root = _repo_root()
    src = root / "skills" / "video-agent-cat-voice"
    if not src.exists():
        raise FileNotFoundError(src)

    skills_dir = Path(args.skills_dir).expanduser().resolve()
    dest = skills_dir / "video-agent-cat-voice"
    skills_dir.mkdir(parents=True, exist_ok=True)
    _copy_skill(src, dest)
    cli = _write_cli(Path(args.bin_dir).expanduser().resolve(), dest)

    print(f"installed skill: {dest}")
    print(f"installed cli:   {cli}")
    print("add this to PATH if needed:")
    print(f"  export PATH=\"{cli.parent}:$PATH\"")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
