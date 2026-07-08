"""Word-level transcription via fal.ai whisper — no local model / torch needed.

Same ``Transcript`` contract as ``WhisperTranscriber`` (``{word, start, end}`` per
word) so subtitle/effects consume one shape regardless of provider. This lets the
post-production engine deploy light (only ffmpeg + a FAL_KEY), instead of bundling
faster-whisper + CTranslate2 model weights.

Flow: extract audio (ffmpeg) → upload to fal → fal-ai/whisper with
``chunk_level=word`` → map chunks to ``Word`` timings.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

from src.video_agent.core.context.media_context import Transcript, Word
from src.video_agent.core.transcript.audio import extract_audio

FAL_WHISPER_MODEL = "fal-ai/whisper"


class FalTranscriber:
    """fal.ai whisper transcriber. Drop-in for WhisperTranscriber."""

    def __init__(self, model: str = FAL_WHISPER_MODEL) -> None:
        self.model = model

    def transcribe(
        self,
        media_path: str | Path,
        language: str | None = None,
        model_size: str | None = None,  # ignored (fal whisper version is fixed) — kept for interface parity
    ) -> Transcript:
        if not os.environ.get("FAL_KEY"):
            raise RuntimeError("FAL_KEY not set — fal transcriber requires it")
        import fal_client

        # 与 faster-whisper 后端对齐:'auto'/'' = 自动检测,转 None,别把哨兵值塞给 fal。
        if language in ("", "auto"):
            language = None

        with tempfile.TemporaryDirectory() as tmp:
            wav = extract_audio(media_path, Path(tmp) / "audio.wav")
            audio_url = fal_client.upload_file(str(wav))
            args: dict = {"audio_url": audio_url, "task": "transcribe", "chunk_level": "word"}
            if language:
                args["language"] = language
            result = fal_client.subscribe(self.model, arguments=args)

        result = result or {}
        words: list[Word] = []
        for c in (result.get("chunks") or []):
            ts = c.get("timestamp") or [None, None]
            token = str(c.get("text", "")).strip()
            if not token or len(ts) < 2 or ts[0] is None or ts[1] is None:
                continue
            words.append(Word(word=token, start=float(ts[0]), end=float(ts[1])))

        lang = language
        inferred = result.get("inferred_languages")
        if isinstance(inferred, list) and inferred:
            lang = inferred[0]
        elif isinstance(result.get("language"), str):
            lang = result["language"]

        return Transcript(language=lang, text=str(result.get("text", "")).strip(), words=words)
