"""Build the Remotion props payload from the transcript + probe + config.

Pure function — no I/O — so it is cheap to unit-test exhaustively.
"""

from __future__ import annotations

import math
import string

from src.video_agent.core.context.media_context import Hook, Transcript
from src.video_agent.core.media.probe import MediaProbe
from src.video_agent.modules.generate.hook.generator import STICKER_EMOJI
from src.video_agent.modules.post.subtitle.config import SubtitleConfig

# Tail padding so the last word/page does not get cut at the very last frame.
_TAIL_PADDING_S = 0.5
_STRIP_CHARS = string.punctuation + "。，！？；：、…—《》「」『』“”‘’"

# FOV hook display window (ms):
_MIN_HOOK_MS = 500       # if speech starts before this, there's no real intro →
_FLOOR_HOOK_MS = 2500    #   show the hook for a default few seconds instead
_NO_SPEECH_HOOK_MS = 3000  # empty transcript → default window

# Named vertical positions → the fraction (from the top) the caption block is
# centred on. "bottom" is special: it keeps the legacy caption_bottom_px anchor
# (ratio is None) so the default behaviour never regresses.
_POSITION_TOP_RATIO = {
    "bottom": None,
    "top": 0.10,
    "center": 0.50,
    "three_fifths": 0.60,
    "four_fifths": 0.80,
}


def build_caption_props(
    transcript: Transcript,
    probe: MediaProbe,
    cfg: SubtitleConfig,
    video_src: str,
    hook: Hook | None = None,
) -> dict:
    fps = round(probe.fps) or 30
    duration_in_frames = max(1, math.ceil((probe.duration + _TAIL_PADDING_S) * fps))
    windows = cfg.caption_windows
    font_size = cfg.font_size
    if cfg.font_size_ratio is not None and cfg.font_size_ratio > 0:
        font_size = max(16, round(probe.height * cfg.font_size_ratio))
    stroke_width = cfg.stroke_width
    if cfg.stroke_width_ratio is not None and cfg.stroke_width_ratio >= 0:
        stroke_width = max(0, round(probe.height * cfg.stroke_width_ratio))
    position_ratio = cfg.position_ratio
    if position_ratio is not None:
        position_ratio = max(0.05, min(0.95, position_ratio))

    def in_caption_window(start_s: float, end_s: float) -> bool:
        if not windows:
            return True
        for window in windows:
            end = window.end if window.end is not None else math.inf
            if end_s > window.start and start_s < end:
                return True
        return False

    words = [
        {
            "word": w.word.strip(_STRIP_CHARS),
            "startMs": round(w.start * 1000),
            "endMs": round(w.end * 1000),
        }
        for w in transcript.words
        if in_caption_window(w.start, w.end)
    ]

    hook_props = None
    if hook is not None and hook.text:
        # FOV hook covers the intro, then auto-fades when speech starts.
        if transcript.words:
            onset = round(transcript.words[0].start * 1000)
            hook_until = onset if onset >= _MIN_HOOK_MS else _FLOOR_HOOK_MS
        else:
            hook_until = _NO_SPEECH_HOOK_MS
        hook_props = {
            "text": hook.text,
            "emoji": STICKER_EMOJI.get(hook.sticker or "", ""),  # 图案 (POV字幕)
            "fontSize": cfg.hook_font_size,
            "color": cfg.hook_color,
            "topPx": cfg.hook_top_px,
            "untilMs": hook_until,
            "strokeColor": cfg.stroke_color,
            "strokeWidth": stroke_width,  # None → HookOverlay keeps its default
        }

    return {
        "videoSrc": video_src,
        "words": words,
        "style": cfg.style,
        "width": probe.width,
        "height": probe.height,
        "fps": fps,
        "durationInFrames": duration_in_frames,
        "fontSize": font_size,
        "fontFamily": cfg.font_family,
        "color": cfg.color,
        "highlightColor": cfg.highlight_color,
        "wordsPerPage": cfg.words_per_page,
        "maxLines": cfg.max_lines,
        "maxCharsPerLine": cfg.max_chars_per_line,
        "uppercase": cfg.uppercase,
        "povText": cfg.pov_text,
        "captionBottomPx": cfg.caption_bottom_px,
        "avoidRegions": [
            {
                "startMs": round(region.start * 1000),
                "endMs": round(region.end * 1000) if region.end is not None else None,
                "positionRatio": region.position_ratio,
            }
            for region in cfg.avoid_regions
        ],
        "strokeColor": cfg.stroke_color,
        "strokeWidth": stroke_width,  # None → renderer keeps preset default
        "bgBox": cfg.bg_box,
        "bgCaptionColor": cfg.bg_caption_color,
        # Vertical position: None for "bottom" (legacy caption_bottom_px anchor),
        # otherwise the from-top fraction the block is centred on.
        "position": cfg.position,
        "captionPositionRatio": position_ratio if position_ratio is not None else _POSITION_TOP_RATIO[cfg.position],
        "hook": hook_props,
    }
