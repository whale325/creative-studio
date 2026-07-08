"""Local licensed audio asset resolution."""

from __future__ import annotations

from pathlib import Path

AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"}


def _key(value: str) -> str:
    return "".join(ch.lower() for ch in value if ch.isalnum())


ALIASES = {
    "ding": ["叮", "提示音", "清脆叮"],
    "alert": ["报警", "错误警告", "警告"],
    "breaking": ["重大事件提示", "咚重磅", "新闻"],
    "shock": ["震惊时刻"],
    "swish": ["搜搜", "刷", "嗖", "唰"],
    "tense": ["紧张转场", "噔紧张事件", "紧张气氛"],
    "news": ["新闻", "新闻快报", "新闻传播", "重大新闻通知", "宣传新闻重大事件"],
    "positive": ["正能量传播", "幸福的感觉", "公平正义"],
    "suspense": ["悬疑恐怖"],
}


def list_audio_files(dirs: list[str]) -> list[Path]:
    found: list[Path] = []
    for directory in dirs:
        root = Path(directory).expanduser()
        if not root.exists():
            continue
        found.extend(path for path in root.rglob("*") if path.suffix.lower() in AUDIO_EXTS)
    return sorted(found)


def resolve_audio_asset(name: str | None, asset_path: str | None, dirs: list[str]) -> Path:
    if asset_path:
        return Path(asset_path).expanduser()
    if not name:
        raise ValueError("name or asset_path is required")

    files = list_audio_files(dirs)
    wanted = [_key(name)]
    for alias in ALIASES.get(name, []):
        wanted.append(_key(alias))
    for path in files:
        stem = _key(path.stem)
        if any(item and item in stem for item in wanted):
            return path
    available = ", ".join(path.stem for path in files[:20])
    raise FileNotFoundError(f"audio asset {name!r} not found; available examples: {available}")
