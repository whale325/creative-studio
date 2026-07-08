"""HookModule — generate the top FOV hook from the video content.

Pipeline contract: requires source_video; ensures a word-level transcript
(analyzing the spoken content) then generates the hook headline. Produces both
``transcript`` (side effect, reused downstream) and ``hook``.

Generator selection: an injected generator wins; otherwise LLM when
ANTHROPIC_API_KEY is set, else the deterministic heuristic so the closed loop
runs with no key.
"""

from __future__ import annotations

import os

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Hook, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.core.transcript.service import WhisperTranscriber
from src.video_agent.modules.generate.hook.generator import (
    HeuristicHookGenerator,
    LLMHookGenerator,
)


class HookConfig(BaseModel):
    whisper_model: str = "base"
    language: str | None = None
    max_words: int = 6


class HookModule(ModuleBase):
    name = "hook"
    requires = ["source_video"]
    produces = ["transcript", "hook"]

    def __init__(self, generator=None, transcriber=None) -> None:
        self._generator = generator
        self._transcriber = transcriber

    def _get_generator(self):
        if self._generator is not None:
            return self._generator
        if os.environ.get("ANTHROPIC_API_KEY"):
            return LLMHookGenerator()
        return HeuristicHookGenerator()

    def _get_transcriber(self):
        if self._transcriber is None:
            self._transcriber = WhisperTranscriber()
        return self._transcriber

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or HookConfig()

        if not ctx.satisfied("transcript"):
            ctx.transcript = self._get_transcriber().transcribe(
                ctx.source_video, language=cfg.language, model_size=cfg.whisper_model
            )

        result = self._get_generator().generate(ctx.transcript)
        ctx.hook = Hook(
            text=result.text,
            hook_type=result.hook_type,
            sticker=result.sticker,
            alternatives=result.alternatives,
        )
        return ctx
