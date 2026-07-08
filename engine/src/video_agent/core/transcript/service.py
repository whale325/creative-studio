"""Word-level transcription via faster-whisper.

Returns the shared ``Transcript`` contract (``{word, start, end}`` per word) so
the subtitle module — and any future module needing timing — consumes one shape.
"""

from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path

from src.video_agent.core.context.media_context import Transcript, Word
from src.video_agent.core.transcript.audio import extract_audio

_WORD_EDGE_RE = re.compile(r"^[^\w']+|[^\w']+$")
_MULTISPACE_RE = re.compile(r"\s+")


def _clean_word(token: str, language: str | None) -> str:
    token = _MULTISPACE_RE.sub(" ", token or "").strip()
    token = _WORD_EDGE_RE.sub("", token)
    if (language or "").startswith("en"):
        token = token.replace("’", "'").replace("`", "'")
    return token


def _dedupe_words(words: list[Word]) -> list[Word]:
    """Remove obvious ASR duplicate fragments without changing real timing.

    faster-whisper can emit the same tiny token twice around VAD/segment joins.
    Keeping both makes subtitles look like bad word breaking, so collapse exact
    adjacent duplicates that overlap or nearly touch.
    """
    out: list[Word] = []
    for word in words:
        if out:
            prev = out[-1]
            if (
                prev.word.lower() == word.word.lower()
                and word.start - prev.end <= 0.08
            ):
                out[-1] = Word(word=prev.word, start=prev.start, end=max(prev.end, word.end))
                continue
        out.append(word)
    return out


def get_transcriber():
    """Pick a transcriber by env. Free local ASR is the default; paid is opt-in.

    ``VIDEO_AGENT_TRANSCRIBER=fal``  → fal.ai whisper (PAID; light: ffmpeg + FAL_KEY).
    ``=local`` / ``=whisper``        → local faster-whisper (free).
    unset (auto)                     → local faster-whisper (free). NEVER silently
                                       falls back to a paid transcriber — keeping
                                       post-production cost-free by default. If
                                       faster-whisper is unavailable, ASR fails loud
                                       with an actionable message instead of quietly
                                       spending on fal.
    """
    provider = (os.environ.get("VIDEO_AGENT_TRANSCRIBER") or "").strip().lower()
    if provider == "fal":
        from src.video_agent.core.transcript.fal_service import FalTranscriber
        return FalTranscriber()
    if provider in ("local", "whisper", "faster-whisper"):
        return WhisperTranscriber()
    # auto: free local only. Paid fal must be opted into explicitly so we never
    # turn "后期理论上不烧钱" into a silent bill.
    return WhisperTranscriber()  # raises a clear error if faster-whisper missing


class WhisperTranscriber:
    def __init__(
        self,
        model_size: str = "base",
        device: str = "cpu",
        compute_type: str = "int8",
    ) -> None:
        self.model_size = model_size
        self.device = device
        self.compute_type = compute_type
        self._model = None
        self._loaded_size: str | None = None

    def _get_model(self, model_size: str):
        # Lazy load + cache; reload only if the requested size changed.
        if self._model is None or self._loaded_size != model_size:
            from faster_whisper import WhisperModel

            self._model = WhisperModel(
                model_size, device=self.device, compute_type=self.compute_type
            )
            self._loaded_size = model_size
        return self._model

    def transcribe(
        self,
        media_path: str | Path,
        language: str | None = None,
        model_size: str | None = None,
    ) -> Transcript:
        # 'auto'/'' 是上游 cfg 约定的"自动检测语言"语义,但 faster-whisper 只认 None
        # (传字符串 'auto' 会报 "'auto' is not a valid language code")。这里统一归一,
        # subtitle/hook/silence_removal/filler_removal 四个调用方共享这一道兜底。
        if language in (None, "", "auto"):
            language = None
        model = self._get_model(model_size or self.model_size)

        with tempfile.TemporaryDirectory() as tmp:
            wav = extract_audio(media_path, Path(tmp) / "audio.wav")
            segments, info = model.transcribe(
                wav,
                language=language,
                word_timestamps=True,
                vad_filter=True,
                beam_size=5,
                best_of=5,
                condition_on_previous_text=False,
                temperature=0.0,
            )

            words: list[Word] = []
            text_parts: list[str] = []
            detected_language = getattr(info, "language", None)
            for seg in segments:
                text_parts.append(seg.text)
                for w in seg.words or []:
                    token = _clean_word(w.word, detected_language)
                    if not token:
                        continue
                    words.append(Word(word=token, start=float(w.start), end=float(w.end)))

        return Transcript(
            language=detected_language,
            text="".join(text_parts).strip(),
            words=_dedupe_words(words),
        )
