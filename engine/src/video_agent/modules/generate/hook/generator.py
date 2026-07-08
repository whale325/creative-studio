"""Generate the top FOV hook headline by analyzing the video's transcript.

Two interchangeable strategies behind one ``generate(transcript) -> HookResult``:
  - HeuristicHookGenerator: extractive, deterministic, no network/key.
  - LLMHookGenerator: Anthropic-backed, richer (needs ANTHROPIC_API_KEY).
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from pydantic import BaseModel, Field

from src.video_agent.core.context.media_context import Transcript

HOOK_TYPES = ("Shock", "Question", "Stat", "POV", "Curiosity")

# 图案库 (5 stickers) — name -> emoji. The FOV hook carries one of these to
# become a "POV字幕" (FOV + 图案).
STICKERS = ("crying", "thief", "warning", "danger", "wry_smile")
STICKER_EMOJI = {
    "crying": "😭",
    "thief": "🥷",
    "warning": "⚠️",
    "danger": "☠️",
    "wry_smile": "😅",
}

# Keyword → sticker, scanned over the transcript (first match wins, in priority
# order danger > thief > crying > warning).
_STICKER_KEYWORDS = [
    ("danger", ("fire", "evacuat", "danger", "emergency", "burn", "flee",
                "wildfire", "flood", "storm", "explos")),
    ("thief", ("steal", "stole", "theft", "robber", "thief", "scam",
               "fraud", "burglar")),
    ("crying", ("cry", "cried", "lost", "gone", "tragic", "died", "death",
                "devastat", "victim", "heartbreak")),
    ("warning", ("warn", "wait", "siren", "alert", "caution", "don't",
                 "danger", "before", "watch out")),
]

_PROMPT_PATH = Path(__file__).parent / "prompts" / "hook_system.md"


class HookResult(BaseModel):
    text: str
    hook_type: str = "Curiosity"
    sticker: str | None = None
    alternatives: list[str] = Field(default_factory=list)


def pick_sticker(text: str, hook_type: str | None = None) -> str | None:
    """Choose a 图案 by scanning text for keywords, falling back to hook_type."""
    low = text.lower()
    for sticker, keywords in _STICKER_KEYWORDS:
        if any(k in low for k in keywords):
            return sticker
    # fallback by hook framing
    if hook_type == "Shock":
        return "danger"
    if hook_type == "Question":
        return "warning"
    return None


def _split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    return [p.strip() for p in parts if p.strip()]


def _shorten(sentence: str, max_words: int) -> str:
    words = re.findall(r"[\w']+", sentence)
    return " ".join(words[:max_words]).upper()


class HeuristicHookGenerator:
    """Pick a hook line straight from the transcript: question > stat > opener."""

    def __init__(self, max_words: int = 6) -> None:
        self.max_words = max_words

    def generate(self, transcript: Transcript) -> HookResult:
        text = (transcript.text or "").strip()
        if not text:
            return HookResult(text="", hook_type="Curiosity", sticker=None)

        sentences = _split_sentences(text)
        alternatives = [_shorten(s, self.max_words) for s in sentences[1:4]]

        question = next((s for s in sentences if "?" in s), None)
        if question:
            result = HookResult(text=_shorten(question, self.max_words),
                                hook_type="Question", alternatives=alternatives)
        else:
            stat = next((s for s in sentences if re.search(r"\d", s)), None)
            if stat:
                result = HookResult(text=_shorten(stat, self.max_words),
                                    hook_type="Stat", alternatives=alternatives)
            else:
                result = HookResult(text=_shorten(sentences[0], self.max_words),
                                    hook_type="Curiosity", alternatives=alternatives)

        # attach 图案 from the whole transcript content (richer than the 6-word hook)
        result.sticker = pick_sticker(text, result.hook_type)
        return result


class LLMHookGenerator:
    """Anthropic-backed. Analyzes the transcript and returns a hook as JSON."""

    def __init__(self, client=None, model: str = "claude-sonnet-4-6",
                 prompt_path: Path | None = None) -> None:
        self._client = client
        self.model = model
        self.prompt_path = prompt_path or _PROMPT_PATH

    def _get_client(self):
        if self._client is None:
            import anthropic

            self._client = anthropic.Anthropic()
        return self._client

    def generate(self, transcript: Transcript) -> HookResult:
        system = self.prompt_path.read_text(encoding="utf-8")
        resp = self._get_client().messages.create(
            model=self.model,
            max_tokens=300,
            system=[{"type": "text", "text": system,
                     "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user",
                       "content": f"Transcript:\n{transcript.text}"}],
        )
        raw = resp.content[0].text if resp.content else ""
        return self._parse(raw)

    @staticmethod
    def _parse(raw: str) -> HookResult:
        raw = raw.strip()
        if raw.startswith("```"):
            raw = raw.split("```", 2)[1]
            raw = raw[4:] if raw.lower().startswith("json") else raw
        data = json.loads(raw)
        ht = data.get("hook_type", "Curiosity")
        if ht not in HOOK_TYPES:
            ht = "Curiosity"
        text = str(data["text"]).strip()
        sticker = data.get("sticker")
        if sticker not in STICKERS:  # trust but verify; derive if invalid/missing
            sticker = pick_sticker(text, ht)
        return HookResult(text=text, hook_type=ht, sticker=sticker,
                          alternatives=list(data.get("alternatives", [])))
