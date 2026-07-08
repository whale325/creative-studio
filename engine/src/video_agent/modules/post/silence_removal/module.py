"""SilenceRemovalModule — 去静音/压节奏(silence removal),转写驱动、纯本地、零成本.

Contract: requires ``source_video``; 若无 transcript 则按 subtitle 同款方式转写;
扫词级时间戳里相邻词之间过长的停顿(``gap > max_gap_s``)记为删除区间(两侧各留
``keep_pad_s``),``trim_edges`` 时再裁掉首词前 / 末词后的长静音;合并重叠区间,在
``[0, duration]`` 上取补集得到保留段,复用 ``FfmpegTrimRenderer`` 重新拼接成片;
注册 ``silence_removed_video`` artifact。Whisper / ffmpeg 等重协作方可注入,便于单测。
"""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.core.transcript.service import get_transcriber
from src.video_agent.modules.post.silence_removal.config import SilenceRemovalConfig
from src.video_agent.modules.post.trim import KeepSegment
from src.video_agent.modules.post.trim.render import FfmpegTrimRenderer


def _merge_intervals(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """合并重叠/相邻的删除区间。"""
    if not intervals:
        return []
    ordered = sorted(intervals)
    merged: list[tuple[float, float]] = [ordered[0]]
    for start, end in ordered[1:]:
        last_start, last_end = merged[-1]
        if start <= last_end:
            merged[-1] = (last_start, max(last_end, end))
        else:
            merged.append((start, end))
    return merged


def _complement(removals: list[tuple[float, float]], duration: float) -> list[KeepSegment]:
    """在 [0, duration] 上对删除区间取补集 → 保留段列表。"""
    keep: list[KeepSegment] = []
    cursor = 0.0
    for start, end in removals:
        start = max(0.0, start)
        end = min(duration, end)
        if start > cursor:
            keep.append(KeepSegment(start=cursor, end=start))
        cursor = max(cursor, end)
    if cursor < duration:
        keep.append(KeepSegment(start=cursor, end=duration))
    return keep


class SilenceRemovalModule(ModuleBase):
    name = "silence_removal"
    requires = ["source_video"]
    produces = ["silence_removed_video"]

    def __init__(self, transcriber=None, renderer=None) -> None:
        self._transcriber = transcriber
        self._renderer = renderer or FfmpegTrimRenderer()

    def _get_transcriber(self):
        if self._transcriber is None:
            self._transcriber = get_transcriber()
        return self._transcriber

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        issues: list[str] = []
        if not ctx.source_video or not Path(ctx.source_video).exists():
            issues.append(f"source_video missing or not found: {ctx.source_video!r}")
        issues.extend(self._renderer.available())
        return issues

    def _find_silences(
        self, words, max_gap: float, pad: float, trim_edges: bool, duration: float
    ) -> tuple[list[tuple[float, float]], int]:
        """扫相邻词停顿(可选含片头/片尾) → (删除区间, 删除段数)。"""
        ordered = sorted(words, key=lambda w: w.start)
        removals: list[tuple[float, float]] = []

        if not ordered:
            return removals, 0

        # 片头长静音:首词出现前的死气
        if trim_edges and ordered[0].start > max_gap:
            start = 0.0
            end = ordered[0].start - pad
            if end > start:
                removals.append((start, end))

        # 词间停顿
        for cur, nxt in zip(ordered, ordered[1:]):
            gap = nxt.start - cur.end
            if gap > max_gap:
                start = cur.end + pad
                end = nxt.start - pad
                if end > start:
                    removals.append((start, end))

        # 片尾长静音:末词结束后的死气
        if trim_edges and (duration - ordered[-1].end) > max_gap:
            start = ordered[-1].end + pad
            end = duration
            if end > start:
                removals.append((start, end))

        return removals, len(removals)

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or SilenceRemovalConfig()

        # 1. ensure word-level transcript (同 subtitle 模式)
        if not ctx.satisfied("transcript"):
            ctx.transcript = self._get_transcriber().transcribe(
                ctx.source_video, language=cfg.language, model_size=cfg.whisper_model
            )

        # 2. resolve video path (默认 source_video;可指定某个上游 video artifact)
        video_path = ctx.source_video
        if cfg.input_artifact_type:
            art = ctx.get_artifact(cfg.input_artifact_type)
            if art:
                video_path = art.path

        duration = probe_media(video_path).duration

        # 3. 找静音 → 删除区间 → 合并 → 补集 = 保留段
        raw_removals, removed_count = self._find_silences(
            ctx.transcript.words, cfg.max_gap_s, cfg.keep_pad_s, cfg.trim_edges, duration
        )
        merged = _merge_intervals(raw_removals)
        removed_seconds = sum(end - start for start, end in merged)
        keep_segments = _complement(merged, duration)

        # 4. render(无可删静音时 keep = 整段,等价于复制原视频)
        out = cfg.output_path or str(
            Path(video_path).with_suffix("").with_name(
                f"{Path(video_path).stem}.silence_removed.mp4"
            )
        )
        final = self._renderer.render(video_path, keep_segments, out, crf=cfg.crf)

        ctx.add_artifact(
            Artifact(
                type="silence_removed_video",
                path=final,
                produced_by=self.name,
                meta={
                    "removed_count": removed_count,
                    "removed_seconds": round(removed_seconds, 3),
                    "kept_segments": len(keep_segments),
                },
            )
        )
        return ctx
