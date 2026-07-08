"""Compile transcript word replacements into timed voice-clone work items."""

from __future__ import annotations

import string
import re

from pydantic import BaseModel, Field

from src.video_agent.core.context.media_context import Transcript, Word
from src.video_agent.modules.post.voice_replace.config import ReplacementRule

_STRIP_CHARS = string.punctuation + "。，！？；：、…—《》「」『』“”‘’"


class ReplacementSegment(BaseModel):
    word_index: int
    source: str
    target: str
    start: float
    end: float
    audio_path: str | None = None
    duck_start_offset_ms: int | None = None


class VoiceReplacementPlan(BaseModel):
    replacements: list[ReplacementSegment] = Field(default_factory=list)
    original_text: str = ""
    revised_text: str = ""


def _normalize(token: str, *, case_sensitive: bool) -> str:
    token = token.strip(_STRIP_CHARS)
    return token if case_sensitive else token.lower()


def _strip_possessive(token: str) -> str:
    lowered = token.lower()
    if lowered.endswith("'s") or lowered.endswith("’s"):
        return token[:-2]
    return token


def _possessive_suffix(token: str) -> str | None:
    lowered = token.lower().rstrip(_STRIP_CHARS)
    if lowered.endswith("'s"):
        return "'s"
    if lowered.endswith("’s"):
        return "’s"
    return None


def _title_if_source_is_capitalized(target: str, source: str) -> str:
    stripped = source.lstrip(_STRIP_CHARS)
    if stripped and stripped[0].isupper():
        return " ".join(part[:1].upper() + part[1:] for part in target.split())
    return target


def _target_for_match(source_text: str, target: str) -> str:
    suffix = _possessive_suffix(source_text)
    if suffix is None:
        return target
    return f"{_title_if_source_is_capitalized(target, source_text)}{suffix}"


def _matches(word: str, rule: ReplacementRule) -> bool:
    left = _strip_possessive(_normalize(word, case_sensitive=rule.case_sensitive))
    right = _strip_possessive(_normalize(rule.source, case_sensitive=rule.case_sensitive))
    if rule.whole_word:
        return left == right
    return right in left


def _replace_word(word: Word, rule: ReplacementRule) -> str:
    if rule.whole_word:
        return _target_for_match(word.word, rule.target)
    if rule.case_sensitive:
        return word.word.replace(rule.source, rule.target)
    idx = word.word.lower().find(rule.source.lower())
    if idx < 0:
        return word.word
    return word.word[:idx] + rule.target + word.word[idx + len(rule.source):]


def _phrase_parts(text: str, *, case_sensitive: bool) -> list[str]:
    text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text)
    return [
        _strip_possessive(_normalize(part, case_sensitive=case_sensitive))
        for part in text.split()
        if _normalize(part, case_sensitive=case_sensitive)
    ]


def _match_phrase(words: list[Word], start: int, rule: ReplacementRule) -> int:
    parts = _phrase_parts(rule.source, case_sensitive=rule.case_sensitive)
    if len(parts) <= 1:
        return 0
    end = start + len(parts)
    if end > len(words):
        return 0
    tokens = [
        _strip_possessive(_normalize(w.word, case_sensitive=rule.case_sensitive))
        for w in words[start:end]
    ]
    return len(parts) if tokens == parts else 0


def build_replacement_plan(
    transcript: Transcript,
    rules: list[ReplacementRule],
) -> VoiceReplacementPlan:
    revised_words: list[str] = []
    segments: list[ReplacementSegment] = []

    idx = 0
    while idx < len(transcript.words):
        word = transcript.words[idx]
        replacement = None
        phrase_len = 0
        for rule in rules:
            phrase_len = _match_phrase(transcript.words, idx, rule)
            if phrase_len:
                matched_words = transcript.words[idx:idx + phrase_len]
                source_text = " ".join(w.word for w in matched_words)
                replacement = _target_for_match(source_text, rule.target)
                segments.append(
                    ReplacementSegment(
                        word_index=idx,
                        source=source_text,
                        target=replacement,
                        start=matched_words[0].start,
                        end=matched_words[-1].end,
                    )
                )
                break
            if _matches(word.word, rule):
                replacement = _replace_word(word, rule)
                segments.append(
                    ReplacementSegment(
                        word_index=idx,
                        source=word.word,
                        target=replacement,
                        start=word.start,
                        end=word.end,
                    )
                )
                break
        revised_words.append(replacement or word.word)
        if phrase_len:
            idx += phrase_len
        else:
            idx += 1

    original_text = transcript.text or " ".join(w.word for w in transcript.words)
    return VoiceReplacementPlan(
        replacements=segments,
        original_text=original_text,
        revised_text=" ".join(revised_words),
    )
