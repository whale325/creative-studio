"""FillerRemovalModule — 去口头禅(filler removal),转写驱动、纯本地、零成本.

Contract: requires ``source_video``; 若无 transcript 则按 subtitle 同款方式转写;
对词级时间戳里命中口头禅的词记为删除区间(前后加 padding),合并重叠区间,在
``[0, duration]`` 上取补集得到保留段,复用 ``FfmpegTrimRenderer`` 重新拼接成片;
注册 ``filler_removed_video`` artifact。Whisper / ffmpeg 等重协作方可注入,便于单测。
"""

from __future__ import annotations

import re
from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.media.probe import probe_media
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.core.transcript.service import get_transcriber
from src.video_agent.modules.post.filler_removal.config import FillerRemovalConfig
from src.video_agent.modules.post.trim import KeepSegment
from src.video_agent.modules.post.trim.render import FfmpegTrimRenderer

# 去掉 token 首尾的非词字符(标点),保留内部;``\w`` 在 Python3 unicode 模式下覆盖 CJK。
_EDGE_PUNCT_RE = re.compile(r"^\W+|\W+$", re.UNICODE)


def _normalize(token: str) -> str:
    return _EDGE_PUNCT_RE.sub("", token).lower().strip()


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


class FillerRemovalModule(ModuleBase):
    name = "filler_removal"
    requires = ["source_video"]
    produces = ["filler_removed_video"]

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

    def _find_removals(
        self, words, fillers: list[str], pad: float, duration: float
    ) -> tuple[list[tuple[float, float]], int]:
        """命中口头禅(含多词短语滑窗) → (删除区间, 命中词数)。"""
        normalized = [_normalize(w.word) for w in words]
        # 把词表拆成 token 序列;按短语长度从长到短优先匹配,避免短词吃掉长短语。
        phrases = sorted(
            ([_normalize(t) for t in f.split() if _normalize(t)] for f in fillers),
            key=len,
            reverse=True,
        )
        phrases = [p for p in phrases if p]

        n = len(words)
        consumed = [False] * n
        removals: list[tuple[float, float]] = []
        hit_count = 0
        for i in range(n):
            if consumed[i]:
                continue
            for tokens in phrases:
                span = len(tokens)
                if i + span > n:
                    continue
                if any(consumed[i + k] for k in range(span)):
                    continue
                if normalized[i : i + span] == tokens:
                    start = max(0.0, words[i].start - pad)
                    end = min(duration, words[i + span - 1].end + pad)
                    if end > start:
                        removals.append((start, end))
                        hit_count += 1
                    for k in range(span):
                        consumed[i + k] = True
                    break
        return removals, hit_count

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        cfg = cfg or FillerRemovalConfig()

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
        pad = cfg.padding_ms / 1000.0

        # 3. 命中口头禅 → 删除区间 → 合并 → 补集 = 保留段
        raw_removals, removed_count = self._find_removals(
            ctx.transcript.words, cfg.fillers, pad, duration
        )
        merged = _merge_intervals(raw_removals)
        removed_seconds = sum(end - start for start, end in merged)
        keep_segments = _complement(merged, duration)

        # 4. render(无命中时 keep = 整段,等价于复制原视频)
        out = cfg.output_path or str(
            Path(video_path).with_suffix("").with_name(
                f"{Path(video_path).stem}.filler_removed.mp4"
            )
        )
        final = self._renderer.render(video_path, keep_segments, out, crf=cfg.crf)

        ctx.add_artifact(
            Artifact(
                type="filler_removed_video",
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
