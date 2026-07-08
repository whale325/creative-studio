"""Word-index matchers for the effects module.

Each matcher walks a transcript's word list and returns the indices that fire.
Matchers are pure, deterministic, and side-effect free — the timeline compiler
unions their results into the final EffectEvent stream.

Design notes
------------
* Matchers operate on ``list[Word]`` rather than ``Transcript`` so timeline
  tests don't have to construct a full Transcript wrapper.
* Word-list matching is case-insensitive and strips surrounding punctuation
  (both ASCII and CJK) so a transcript token like ``"重要！"`` still matches
  a config entry ``"重要"``.
* Punctuation matching looks at the *final* char only — that's the gesture
  users mean by "fire on exclamation".
* ``every_n_words`` fires on the Nth, 2Nth, ... word (1-indexed), so N=10
  fires on the 10th and 20th words. N=1 fires on every word (allowed; the
  pydantic validator only forbids N<=0).
"""

from __future__ import annotations

import string

from src.video_agent.core.context.media_context import Word
from src.video_agent.modules.post.effects.config import TriggerMatch

# Characters trimmed from both ends of a word token before list-matching.
# Covers ASCII punctuation + the common CJK punctuation set; deliberately
# does NOT include whitespace — whisper never emits leading/trailing spaces.
_STRIP_CHARS = string.punctuation + "。，！？；：、…—《》「」『』“”‘’"


def _normalize(token: str) -> str:
    """Lowercase + strip surrounding punctuation for case-insensitive matching."""
    return token.strip(_STRIP_CHARS).lower()


def match_words(words: list[Word], targets: list[str]) -> list[int]:
    """Indices of words whose normalised token is in ``targets``.

    Targets are themselves lowercased for symmetric matching. Empty target
    list → no hits (avoids a degenerate "match everything" footgun).
    """
    if not targets:
        return []
    needles = {t.lower() for t in targets}
    return [i for i, w in enumerate(words) if _normalize(w.word) in needles]


def match_punctuation(words: list[Word], puncts: list[str]) -> list[int]:
    """Indices of words whose final character is in ``puncts``."""
    if not puncts:
        return []
    punct_set = set(puncts)
    return [i for i, w in enumerate(words) if w.word and w.word[-1] in punct_set]


def match_emphasis(words: list[Word]) -> list[int]:
    """Indices of words marked emphasis=True by an upstream detector."""
    return [i for i, w in enumerate(words) if w.emphasis]


def match_every_n(words: list[Word], n: int) -> list[int]:
    """Indices of every Nth word (1-indexed): N=3 → [2, 5, 8, ...].

    Defensive against N<=0 (the pydantic validator rejects this, but the
    matcher is also called from tests that bypass the config layer).
    """
    if n <= 0:
        return []
    return [i for i in range(len(words)) if (i + 1) % n == 0]


def resolve_match(words: list[Word], match: TriggerMatch) -> set[int]:
    """Union the indices fired by every enabled dimension of ``match``.

    All four dimensions are OR-combined: a word fires the trigger if ANY
    dimension hits. Returns a set (caller sorts if order matters).
    """
    hits: set[int] = set()
    if match.words:
        hits.update(match_words(words, match.words))
    if match.punctuation:
        hits.update(match_punctuation(words, match.punctuation))
    if match.emphasis:
        hits.update(match_emphasis(words))
    if match.every_n_words is not None:
        hits.update(match_every_n(words, match.every_n_words))
    return hits
