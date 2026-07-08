"""Word replacement + voice-clone module.

This module compiles transcript word replacements into timed segments. If a
voice-clone synthesizer is injected, it also materialises per-word replacement
audio files. Final waveform splicing is intentionally left for a later audio
edit module so this module remains provider-agnostic and testable.
"""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext, Transcript, Word
from src.video_agent.core.transcript.audio import extract_audio
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.voice_replace.config import VoiceReplaceConfig
from src.video_agent.modules.post.voice_replace.plan import build_replacement_plan
from src.video_agent.modules.post.voice_replace.audio_patch import FfmpegAudioPatcher, _probe_duration
from src.video_agent.modules.post.voice_replace.separation import get_stem_separator
from src.video_agent.modules.post.voice_replace.synth import (
    DisabledVoiceCloneSynthesizer,
    ElevenLabsVoiceCloneSynthesizer,
    HttpVoiceCloneSynthesizer,
    LocalSaySynthesizer,
)
from src.video_agent.modules.post.video_input import resolve_video_artifact


class VoiceReplaceModule(ModuleBase):
    name = "voice_replace"
    requires = ["transcript"]
    produces = ["voice_replacement_plan", "voice_replaced_video"]

    def __init__(self, synthesizer=None, audio_patcher=None, stem_separator=None) -> None:
        self._synthesizer = synthesizer
        self._audio_patcher = audio_patcher or FfmpegAudioPatcher()
        # 工厂按 env 选 fal(轻,走 FAL_KEY)/ 本地 demucs
        self._stem_separator = stem_separator or get_stem_separator()

    def _get_synthesizer(self, cfg: VoiceReplaceConfig):
        if self._synthesizer is not None:
            return self._synthesizer
        if cfg.provider == "http":
            return HttpVoiceCloneSynthesizer(
                cfg.provider_url,
                api_key=cfg.provider_api_key,
            )
        if cfg.provider == "elevenlabs":
            return ElevenLabsVoiceCloneSynthesizer(
                cfg.voice_id,
                api_key=cfg.provider_api_key,
                model_id=cfg.model_id,
                output_format=cfg.output_format,
                stability=cfg.stability,
                similarity_boost=cfg.similarity_boost,
                style=cfg.style,
                use_speaker_boost=cfg.use_speaker_boost,
                speed=cfg.speed,
            )
        if cfg.provider == "say":
            return LocalSaySynthesizer()
        return DisabledVoiceCloneSynthesizer()

    def _input_video(self, ctx: MediaContext, cfg: VoiceReplaceConfig) -> str | None:
        if cfg.input_artifact_type:
            artifact = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
            return artifact.path if artifact else None
        artifact = resolve_video_artifact(ctx)
        if artifact:
            return artifact.path
        return ctx.source_video

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        issues: list[str] = []
        if cfg is None:
            return ["VoiceReplaceConfig is required"]
        if not isinstance(cfg, VoiceReplaceConfig):
            return ["cfg must be VoiceReplaceConfig"]
        input_video = self._input_video(ctx, cfg)
        if cfg.synthesize:
            if cfg.provider == "elevenlabs":
                pass
            elif not cfg.reference_audio:
                if not input_video:
                    issues.append(
                        "reference_audio or source_video is required when synthesize=True"
                    )
            elif not Path(cfg.reference_audio).exists():
                issues.append(f"reference_audio not found: {cfg.reference_audio!r}")
            issues.extend(self._get_synthesizer(cfg).available())
        if cfg.splice:
            if not cfg.synthesize:
                issues.append("synthesize=True is required when splice=True")
            if not input_video or not Path(input_video).exists():
                issues.append("source video not found for voice replacement splice")
            if cfg.audio_mix_mode == "stems":
                has_stems = bool(cfg.vocal_stem_path and cfg.background_stem_path)
                if cfg.vocal_stem_path and not Path(cfg.vocal_stem_path).exists():
                    issues.append(f"vocal_stem_path not found: {cfg.vocal_stem_path!r}")
                if cfg.background_stem_path and not Path(cfg.background_stem_path).exists():
                    issues.append(
                        f"background_stem_path not found: {cfg.background_stem_path!r}"
                    )
                if not has_stems and not cfg.separate_audio:
                    issues.append(
                        "stems mode requires vocal/background stem paths or separate_audio=True"
                    )
                if not has_stems and cfg.separate_audio:
                    issues.extend(self._stem_separator.available())
            issues.extend(self._audio_patcher.available())
        return issues

    def _ensure_reference_audio(
        self,
        ctx: MediaContext,
        cfg: VoiceReplaceConfig,
        audio_dir: Path,
    ) -> str:
        if cfg.reference_audio:
            return cfg.reference_audio
        input_video = self._input_video(ctx, cfg)
        if input_video is None:
            raise RuntimeError("source_video is required to extract reference audio")
        out = audio_dir / "reference.wav"
        extract_audio(input_video, out)
        return str(out)

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or VoiceReplaceConfig(replacements=[])
        plan = build_replacement_plan(ctx.transcript, cfg.replacements)
        _apply_duck_start_offsets(ctx.transcript, plan, cfg)

        audio_dir = Path(cfg.output_audio_dir or f"projects/{ctx.project_id}/voice_replace_audio")
        if cfg.synthesize:
            audio_dir.mkdir(parents=True, exist_ok=True)
            reference_audio = self._ensure_reference_audio(ctx, cfg, audio_dir)
            synthesizer = self._get_synthesizer(cfg)
            for i, segment in enumerate(plan.replacements):
                out_audio = audio_dir / f"replacement-{i:03d}.wav"
                segment.audio_path = synthesizer.synthesize(
                    segment,
                    reference_audio,
                    out_audio,
                    language=cfg.language,
                )

        out = Path(cfg.output_plan_path or f"projects/{ctx.project_id}/voice_replacement_plan.json")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(plan.model_dump_json(indent=2), encoding="utf-8")

        ctx.add_artifact(
            Artifact(
                type="voice_replacement_plan",
                path=str(out),
                produced_by=self.name,
                meta={
                    "replacement_count": len(plan.replacements),
                    "synthesized": cfg.synthesize,
                    "provider": cfg.provider,
                },
            )
        )
        ctx.metadata["voice_revised_text"] = plan.revised_text
        ctx.transcript = _apply_replacement_plan_to_transcript(ctx.transcript, plan)

        if cfg.splice:
            input_video = self._input_video(ctx, cfg)
            if not plan.replacements:
                ctx.add_artifact(
                    Artifact(
                        type="voice_replaced_video",
                        path=str(input_video),
                        produced_by=self.name,
                        meta={
                            "replacement_count": 0,
                            "provider": cfg.provider,
                            "audio_mix_mode": cfg.audio_mix_mode,
                            "skipped": True,
                            "reason": "no matching replacement words",
                        },
                    )
                )
                return ctx
            out_video = Path(
                cfg.output_video_path
                or Path(input_video).with_suffix("").as_posix() + ".voice_replaced.mp4"
            )
            vocal_stem_path = cfg.vocal_stem_path
            background_stem_path = cfg.background_stem_path
            if cfg.audio_mix_mode == "stems" and not (vocal_stem_path and background_stem_path):
                stems_dir = Path(
                    cfg.stems_dir or f"projects/{ctx.project_id}/voice_replace_stems"
                )
                stems = self._stem_separator.separate(input_video, stems_dir)
                vocal_stem_path = stems.vocals
                background_stem_path = stems.background
            patched = self._audio_patcher.patch(
                input_video,
                plan,
                out_video,
                mute_padding_ms=cfg.mute_padding_ms,
                pre_mute_padding_ms=cfg.pre_mute_padding_ms,
                post_mute_padding_ms=cfg.post_mute_padding_ms,
                duck_start_offset_ms=cfg.duck_start_offset_ms,
                fit_to_window=cfg.fit_to_window,
                replacement_timing_mode=cfg.replacement_timing_mode,
                replacement_window_padding_ms=cfg.replacement_window_padding_ms,
                min_replacement_window_ms=cfg.min_replacement_window_ms,
                duck_volume=cfg.duck_volume,
                replacement_gain=cfg.replacement_gain,
                video_timewarp=cfg.video_timewarp,
                vocal_stem_path=vocal_stem_path if cfg.audio_mix_mode == "stems" else None,
                background_stem_path=(
                    background_stem_path if cfg.audio_mix_mode == "stems" else None
                ),
            )
            if cfg.video_timewarp:
                ctx.transcript = _apply_video_timewarp_to_transcript(ctx.transcript, plan)
            ctx.add_artifact(
                Artifact(
                    type="voice_replaced_video",
                    path=patched,
                    produced_by=self.name,
                    meta={
                        "replacement_count": len(plan.replacements),
                        "provider": cfg.provider,
                        "audio_mix_mode": cfg.audio_mix_mode,
                        "vocal_stem_path": vocal_stem_path,
                        "background_stem_path": background_stem_path,
                    },
                )
            )
        return ctx


def _apply_replacement_plan_to_transcript(
    transcript: Transcript | None,
    plan,
) -> Transcript | None:
    if transcript is None or not plan.replacements:
        return transcript
    replacements = {segment.word_index: segment for segment in plan.replacements}
    words: list[Word] = []
    index = 0
    while index < len(transcript.words):
        segment = replacements.get(index)
        if segment is None:
            words.append(transcript.words[index])
            index += 1
            continue
        source_len = max(1, len(str(segment.source).split()))
        original = transcript.words[index]
        words.append(
            Word(
                word=segment.target,
                start=segment.start,
                end=segment.end,
                emphasis=original.emphasis,
            )
        )
        index += source_len
    return Transcript(
        language=transcript.language,
        text=plan.revised_text,
        words=words,
    )


_SENTENCE_BREAK_SUFFIXES = tuple(".!?;:，。！？；：、,…")


def _apply_duck_start_offsets(
    transcript: Transcript | None,
    plan,
    cfg: VoiceReplaceConfig,
) -> None:
    if not plan.replacements:
        return
    for segment in plan.replacements:
        if cfg.duck_start_offset_mode == "never":
            segment.duck_start_offset_ms = 0
            continue
        if cfg.duck_start_offset_mode == "always":
            segment.duck_start_offset_ms = cfg.duck_start_offset_ms
            continue
        if _has_sentence_break_before(transcript, segment, cfg):
            segment.duck_start_offset_ms = 0
        else:
            segment.duck_start_offset_ms = (
                _effective_pre_mute_padding_ms(cfg) + cfg.duck_start_offset_ms
            )


def _effective_pre_mute_padding_ms(cfg: VoiceReplaceConfig) -> int:
    return cfg.mute_padding_ms if cfg.pre_mute_padding_ms is None else cfg.pre_mute_padding_ms


def _apply_video_timewarp_to_transcript(
    transcript: Transcript | None,
    plan,
) -> Transcript | None:
    if transcript is None or not plan.replacements:
        return transcript
    shifts: list[tuple[float, float]] = []
    for segment in plan.replacements:
        if not segment.audio_path:
            continue
        original_duration = max(0.05, segment.end - segment.start)
        replacement_duration = max(0.05, _probe_duration(segment.audio_path))
        delta = max(0.0, replacement_duration - original_duration)
        if delta > 0.01:
            shifts.append((segment.end, delta))
    if not shifts:
        return transcript

    words: list[Word] = []
    for word in transcript.words:
        cumulative = sum(delta for boundary, delta in shifts if word.start >= boundary)
        words.append(
            Word(
                word=word.word,
                start=word.start + cumulative,
                end=word.end + cumulative,
                emphasis=word.emphasis,
            )
        )
    return Transcript(language=transcript.language, text=transcript.text, words=words)


def _has_sentence_break_before(
    transcript: Transcript | None,
    segment,
    cfg: VoiceReplaceConfig,
) -> bool:
    if transcript is None or segment.word_index <= 0:
        return True
    previous = transcript.words[segment.word_index - 1]
    if previous.word.rstrip().endswith(_SENTENCE_BREAK_SUFFIXES):
        return True
    return segment.start - previous.end >= cfg.duck_sentence_pause_threshold_s
