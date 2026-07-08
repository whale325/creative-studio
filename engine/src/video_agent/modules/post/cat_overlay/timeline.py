"""Compile keyword-triggered CTA overlay events from a transcript."""

from __future__ import annotations

import string
from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Transcript, Word
from src.video_agent.modules.post.cat_overlay.config import CatOverlayConfig, CatTrigger

_STRIP_CHARS = string.punctuation + "。，！？；：、…—《》「」『』“”‘’"
_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
_VIDEO_EXTS = {".mp4", ".mov", ".webm", ".m4v"}


class CatOverlayEvent(BaseModel):
    asset_path: str
    asset_type: str
    mode: str = "overlay"
    start_ms: int
    end_ms: int
    triggered_by_word: int
    keyword: str
    position: str
    width_ratio: float
    opacity: float
    enter: str


def _normalize(token: str) -> str:
    return token.strip(_STRIP_CHARS).lower()


def _asset_type(trigger: CatTrigger) -> str:
    if trigger.asset_type != "auto":
        return trigger.asset_type
    ext = Path(trigger.asset_path).suffix.lower()
    if ext in _VIDEO_EXTS:
        return "video"
    if ext in _IMAGE_EXTS:
        return "image"
    return "image"


def _match_keyword(word: Word, keywords: list[str]) -> str | None:
    token = _normalize(word.word)
    for keyword in keywords:
        if token == _normalize(keyword):
            return keyword
    return None


def _phrase_tokens(trigger: CatTrigger) -> list[str]:
    if len(trigger.words) == 1:
        return [_normalize(p) for p in trigger.words[0].split() if _normalize(p)]
    return [_normalize(p) for p in trigger.words if _normalize(p)]


def _match_phrase(words: list[Word], start_idx: int, trigger: CatTrigger) -> str | None:
    phrase = _phrase_tokens(trigger)
    if not phrase:
        return None
    if start_idx + len(phrase) > len(words):
        return None
    for offset, expected in enumerate(phrase):
        if _normalize(words[start_idx + offset].word) != expected:
            return None
    return " ".join(phrase)


#: Sentinel ``triggered_by_word`` for events fired by an explicit time range.
TIME_TRIGGERED = -1


def compile_cat_timeline(
    transcript: Transcript | None,
    cfg: CatOverlayConfig,
) -> list[CatOverlayEvent]:
    words = transcript.words if transcript is not None else []

    events: list[CatOverlayEvent] = []
    for trigger in cfg.triggers:
        kind = _asset_type(trigger)

        # Explicit time-range overlays — transcript-independent.
        for tr in trigger.time_ranges:
            events.append(
                CatOverlayEvent(
                    asset_path=trigger.asset_path,
                    asset_type=kind,
                    mode="overlay",
                    start_ms=tr.start_ms,
                    end_ms=tr.end_ms,
                    triggered_by_word=TIME_TRIGGERED,
                    keyword="@time",
                    position=trigger.position,
                    width_ratio=trigger.width_ratio,
                    opacity=trigger.opacity,
                    enter=trigger.enter,
                )
            )

        # Keyword dimensions below need a transcript; skip if none / no words.
        if not trigger.words or not words:
            continue
        if trigger.mode == "replace_after":
            phrase = _phrase_tokens(trigger)
            for idx in range(len(words)):
                keyword = _match_phrase(words, idx, trigger)
                if keyword is None:
                    continue
                last_word_idx = idx + len(phrase) - 1
                last_word = words[last_word_idx]
                cut_ms = round(last_word.end * 1000)
                events.append(
                    CatOverlayEvent(
                        asset_path=trigger.asset_path,
                        asset_type=kind,
                        mode=trigger.mode,
                        start_ms=cut_ms,
                        end_ms=cut_ms,
                        triggered_by_word=last_word_idx,
                        keyword=keyword,
                        position=trigger.position,
                        width_ratio=trigger.width_ratio,
                        opacity=trigger.opacity,
                        enter=trigger.enter,
                    )
                )
            continue

        for idx, word in enumerate(words):
            keyword = _match_keyword(word, trigger.words)
            if keyword is None:
                continue
            start_ms = round(word.start * 1000)
            events.append(
                CatOverlayEvent(
                    asset_path=trigger.asset_path,
                    asset_type=kind,
                    mode=trigger.mode,
                    start_ms=start_ms,
                    end_ms=start_ms + trigger.duration_ms,
                    triggered_by_word=idx,
                    keyword=keyword,
                    position=trigger.position,
                    width_ratio=trigger.width_ratio,
                    opacity=trigger.opacity,
                    enter=trigger.enter,
                )
            )
    events.sort(key=lambda e: (e.start_ms, e.asset_path, e.triggered_by_word))
    return events
