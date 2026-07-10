"""Server-side direct-module edit planner.

Single source of truth for "大白话 → 编辑单". An LLM is given the engine's real
module config schemas (built from CONFIGS, so the catalog never drifts) plus the
intent mappings ported from the studio frontend, and emits module steps directly
as ``{"steps":[{"module","config"}]}`` — full module power, no lossy abstraction.

The route validates the emitted steps against the same pydantic configs before
returning, so a bad LLM payload surfaces an explainable error instead of failing
later inside a job. Used by ``POST /video_agent/plan`` and callable by any bot.
"""

from __future__ import annotations

import json
import re
from typing import Any

from pydantic import BaseModel

from src.video_agent.core.llm.providers import ChatProvider


# Config keys that are engine-internal plumbing, not user-facing edit params —
# hidden from the LLM so it doesn't try to set output paths / codecs.
_INTERNAL_CFG = {
    "output_path",
    "output_video_path",
    "input_artifact_type",
    "crf",
    "ffmpeg_preset",
    "whisper_model",
}
# Modules that no-op without triggers — the LLM must always supply triggers.
_TRIGGER_MODULES = {"effects"}

# Modules the *text* planner can never fulfil because they require an external
# user-uploaded asset the LLM cannot supply. Keep this empty for modules like
# pip_overlay: the Studio page passes uploaded attachment URLs into the request,
# and _config_has_placeholder still blocks hallucinated placeholders.
_PLANNER_EXCLUDE: set[str] = set()
_PLANNER_HIDDEN_ALIASES = {"cat_overlay"}

# A string value that clearly is a template placeholder, not a real asset path.
_PLACEHOLDER_RE = re.compile(r"[<>]|请填写|占位|placeholder|你的文件|your[-_ ]?file", re.I)
_ASSET_RE = re.compile(r"(?:file://|https?://|/uploads/|/tmp/|/Users/)[^\s，,；;\"'）)]+")
DEFAULT_ELEVENLABS_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"


def _looks_like_placeholder(value: Any) -> bool:
    return isinstance(value, str) and bool(_PLACEHOLDER_RE.search(value))


def _config_has_placeholder(cfg: Any) -> bool:
    """True if any string anywhere in the config is a placeholder asset path."""
    if isinstance(cfg, dict):
        return any(_config_has_placeholder(v) for v in cfg.values())
    if isinstance(cfg, list):
        return any(_config_has_placeholder(v) for v in cfg)
    return _looks_like_placeholder(cfg)


def _preferred_corner(*texts: str) -> str:
    joined = " ".join(t for t in texts if t)
    if "右下" in joined or "bottom_right" in joined:
        return "bottom_right"
    if "右上" in joined or "top_right" in joined:
        return "top_right"
    if "左上" in joined or "top_left" in joined:
        return "top_left"
    if "左下" in joined or "bottom_left" in joined:
        return "bottom_left"
    return ""


def _preferred_grid_position(*texts: str) -> str:
    joined = " ".join(t for t in texts if t)
    if "左上" in joined or "top_left" in joined:
        return "top_left"
    if "上中" in joined or "顶部居中" in joined or "top_center" in joined:
        return "top_center"
    if "右上" in joined or "top_right" in joined:
        return "top_right"
    if "左中" in joined or "中左" in joined or "middle_left" in joined:
        return "middle_left"
    if "正中" in joined or "居中" in joined or "center" in joined:
        return "center"
    if "右中" in joined or "中右" in joined or "middle_right" in joined:
        return "middle_right"
    if "左下" in joined or "bottom_left" in joined:
        return "bottom_left"
    if "下中" in joined or "底部居中" in joined or "bottom_center" in joined:
        return "bottom_center"
    if "右下" in joined or "bottom_right" in joined:
        return "bottom_right"
    return "top_right"


def _negates_person_matting(text: str) -> bool:
    return bool(re.search(r"(?:不|不要|不用|无需|非|别)(?:做|做人|使用|启用|要)?[^。；,，\n]{0,8}(?:人像抠图|人物抠图|抠像)", text))


def _rule_based_sticker_plan(text: str) -> dict[str, Any] | None:
    if not re.search(r"贴纸|sticker|警告(?:素材|图片|图)|惊恐(?:素材|图片|图)", text, re.I):
        return None
    asset = next((m.group(0) for m in _ASSET_RE.finditer(text)), "")
    if not asset:
        return {
            "reply": "要加警告/惊恐贴纸的话，请先上传贴纸图片素材；我会按九宫格位置和宽高比例放置。",
            "steps": [],
        }
    start = 0.0
    end = 3.0
    seconds = re.findall(r"(\d+(?:\.\d+)?)\s*(?:-|到|至)\s*(\d+(?:\.\d+)?)\s*秒", text)
    if seconds:
        start, end = float(seconds[0][0]), float(seconds[0][1])
    elif "3-6" in text or "3 到 6" in text or "3至6" in text:
        start, end = 3.0, 6.0
    return {
        "reply": "已识别为贴纸叠加：使用上传贴纸素材，按九宫格位置和宽高比例放到视频里，确认即剪。",
        "steps": [
            {
                "module": "sticker_overlay",
                "config": {
                    "stickers": [
                        {
                            "asset_path": asset,
                            "start": start,
                            "end": end,
                            "grid_position": _preferred_grid_position(text),
                            "width_ratio": 1 / 3,
                            "height_ratio": 1 / 3,
                        }
                    ],
                    "crf": 18,
                },
            }
        ],
    }


def _rule_based_trim_plan(text: str) -> dict[str, Any] | None:
    if not re.search(r"裁剪|截取|掐头|去尾|只要|保留.*(?:片段|时间段)|trim|cut", text, re.I):
        return None
    range_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:-|到|至)\s*(\d+(?:\.\d+)?)\s*秒", text)
    if not range_match:
        return {
            "reply": "裁剪需要明确保留时间段，例如：只保留第1秒到第8秒。",
            "steps": [],
        }
    start, end = float(range_match.group(1)), float(range_match.group(2))
    if end <= start:
        return {
            "reply": "裁剪时间段无效：结束秒数必须大于开始秒数。",
            "steps": [],
        }
    return {
        "reply": f"已识别裁剪：保留 {start:g}-{end:g}s，确认即剪。",
        "steps": [
            {
                "module": "trim",
                "config": {"segments": [{"start": start, "end": end}], "crf": 18},
            }
        ],
    }


def _extract_seconds_window(text: str, *, default_start: float, default_duration: float) -> tuple[float, float]:
    range_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:-|到|至)\s*(\d+(?:\.\d+)?)\s*秒", text)
    if range_match:
        start, end = float(range_match.group(1)), float(range_match.group(2))
        if end > start:
            return start, end
    at_match = re.search(r"(?:第|在|从)?\s*(\d+(?:\.\d+)?)\s*秒", text)
    if at_match:
        start = float(at_match.group(1))
        return start, start + default_duration
    return default_start, default_start + default_duration


def _infer_effect_name(text: str) -> str:
    pairs = [
        (r"闪白|flash", "flash"),
        (r"抖动|震动|shake", "shake"),
        (r"猛推|冲击放大|zoom[_\s-]*punch", "zoom_punch"),
        (r"缩放|放大缩小|zoom", "zoom"),
        (r"闪烁|flicker", "flicker"),
        (r"模糊|blur", "blur_pulse"),
        (r"暗角|vignette", "vignette_pulse"),
        (r"色差|chroma", "chroma_glitch"),
        (r"扫描线|crt", "crt_scanline"),
        (r"故障|glitch", "glitch"),
        (r"胶片|颗粒|grain", "film_grain"),
    ]
    for pattern, effect in pairs:
        if re.search(pattern, text, re.I):
            return effect
    return "flash"


def _rule_based_effect_plan(text: str) -> dict[str, Any] | None:
    if not re.search(r"画面特效|视觉特效|画面转场效果|转场效果|加特效|闪白|抖动|震动|猛推|冲击放大|缩放|闪烁|模糊|暗角|色差|扫描线|故障|胶片|颗粒|flash|shake|zoom|flicker|glitch|grain|crt|chroma", text, re.I):
        return None
    effect = _infer_effect_name(text)
    start, end = _extract_seconds_window(text, default_start=2.0, default_duration=0.45)
    return {
        "reply": f"已识别画面特效：{effect}，时间 {start:g}-{end:g}s，确认即剪。",
        "steps": [
            {
                "module": "effects",
                "config": {
                    "triggers": [
                        {
                            "effect": effect,
                            "intensity": 0.72,
                            "match": {"time_ranges": [{"start": start, "end": end}]},
                        }
                    ],
                    "crf": 18,
                },
            }
        ],
    }


def _infer_transition_sfx(text: str) -> str:
    pairs = [
        (r"叮|ding", "ding"),
        (r"嗖嗖|swish[_\s-]*swish", "swish_swish"),
        (r"woosh|呼啸", "woosh"),
        (r"嗖|swish", "swish"),
        (r"匕首|dagger", "dagger"),
        (r"唰|slash", "slash"),
    ]
    for pattern, sfx in pairs:
        if re.search(pattern, text, re.I):
            return sfx
    return "woosh"


def _rule_based_transition_sfx_plan(text: str) -> dict[str, Any] | None:
    if not re.search(r"内置音效|转场音效|音效.*(?:woosh|嗖|叮|唰|匕首|呼啸)|(?:woosh|swish|ding|slash|dagger)", text, re.I):
        return None
    if not re.search(r"内置音效|转场音效|音效", text, re.I) and not re.search(r"(?:加|在|第)[^。；,，\n]{0,16}(?:woosh|swish|ding|slash|dagger|嗖|叮|唰|匕首|呼啸)", text, re.I):
        return None
    at, _ = _extract_seconds_window(text, default_start=2.0, default_duration=0.4)
    sfx = _infer_transition_sfx(text)
    return {
        "reply": f"已识别内置转场音效：{sfx}，时间 {at:g}s，确认即剪。",
        "steps": [
            {
                "module": "transitions",
                "config": {
                    "transitions": [
                        {
                            "at": at,
                            "transition": "flash_white",
                            "duration_ms": 360,
                            "intensity": 0.45,
                            "sfx": sfx,
                            "sfx_volume": 0.75,
                        }
                    ],
                    "crf": 18,
                },
            }
        ],
    }


def _rule_based_audio_mix_plan(text: str) -> dict[str, Any] | None:
    if not re.search(r"BGM|背景音乐|配乐|配音素材|旁白素材|配音/旁白|旁白|配音|上传音频|上传音乐|音效文件|独立音效|audio", text, re.I):
        return None
    asset = next((m.group(0) for m in _ASSET_RE.finditer(text)), "")
    if not asset:
        return {
            "reply": "BGM/配音/独立音效需要先上传音频素材；上传成功后我会把素材路径写进 audio_mix 再剪辑。",
            "steps": [],
        }
    start, end = _extract_seconds_window(text, default_start=0.0, default_duration=3.0)
    if re.search(r"音效文件|独立音效|sfx", text, re.I):
        return {
            "reply": "已识别上传音效文件叠加，确认即剪。",
            "steps": [
                {
                    "module": "audio_mix",
                    "config": {
                        "sfx": [{"at": start, "asset_path": asset, "volume": 0.65, "duration": max(0.2, end - start)}],
                        "original_volume": 1.0,
                    },
                }
            ],
        }
    if re.search(r"配音素材|旁白素材|配音/旁白|旁白|voiceover|voice over", text, re.I):
        return {
            "reply": "已识别上传配音/旁白素材混入，确认即剪。",
            "steps": [
                {
                    "module": "audio_mix",
                    "config": {
                        "bgm": {
                            "asset_path": asset,
                            "start": 0.0,
                            "volume": 0.9,
                            "fade_in": 0.05,
                            "fade_out": 0.4,
                            "loop": False,
                            "duck_against_original": False,
                            "label": "voiceover",
                        },
                        "original_volume": 0.18,
                    },
                }
            ],
        }
    original_volume = 0.18 if re.search(r"压低原声|降低原声|保留原声|混入", text) else 0.0
    return {
        "reply": "已识别上传音频/BGM混音，确认即剪。",
        "steps": [
            {
                "module": "audio_mix",
                "config": {
                    "bgm": {"asset_path": asset, "start": 0.0, "volume": 0.75, "fade_in": 0.4, "fade_out": 0.8, "loop": True},
                    "original_volume": original_volume,
                },
            }
        ],
    }


def _rule_based_lipsync_plan(text: str) -> dict[str, Any] | None:
    if not re.search(r"唇形|嘴型|对口型|lip\s*sync|lipsync", text, re.I):
        return None
    return {
        "reply": "已识别唇形矫正需求；当前代码只有 FAL 辅助脚本，尚未接成 video_agent 标准剪辑模块，而且需要有效 FAL_KEY 才能执行。",
        "steps": [],
    }


def _clean_replacement_term(value: str) -> str:
    value = value.strip()
    value = re.sub(r"^(?:视频|口播|视频口播|里|里面|中的|的|把|将|中)+", "", value).strip()
    value = value.strip("「」“”\"'` ，,。；;：:")
    return value.strip()


def _preferred_voice_id(text: str) -> str:
    match = re.search(r"voice[_\s-]*id\s*[:：=]\s*([A-Za-z0-9_-]{8,})", text, re.I)
    if match:
        return match.group(1)
    return DEFAULT_ELEVENLABS_VOICE_ID


def _rule_based_voice_replace_plan(text: str) -> dict[str, Any] | None:
    if re.search(r"CTA|落地页|尾板|结尾|landing|end\s*card", text, re.I):
        return None
    if not re.search(r"声音替换|词替换|替换成|换成|改成|换声", text, re.I):
        return None
    forced = re.search(r"NewsBreak", text, re.I) and re.search(r"Local\s+All", text, re.I)
    voice_id = _preferred_voice_id(text)
    if forced:
        source, target = "NewsBreak", "Local All"
        return {
            "reply": f"已识别声音替换：把 {source} 换成 {target}，确认即剪。",
            "steps": [
                {"module": "hook", "config": {"whisper_model": "base", "language": "en"}},
                {
                    "module": "voice_replace",
                    "config": {
                        "replacements": [{"source": source, "target": target}],
                        "synthesize": True,
                        "splice": True,
                        "provider": "elevenlabs",
                        "voice_id": voice_id,
                        "fit_to_window": True,
                        "replacement_timing_mode": "source_speech_rate",
                    },
                },
            ],
        }
    patterns = [
        r"把\s*(?:视频口播里(?:的)?|视频里(?:的)?|口播里(?:的)?|口播(?:中)?(?:的)?|)\s*(.+?)\s*(?:替换成|换成|改成)\s*(.+?)(?:[，,。；;]|并|$)",
        r"将\s*(?:视频口播里(?:的)?|视频里(?:的)?|口播里(?:的)?|口播(?:中)?(?:的)?|)\s*(.+?)\s*(?:替换成|换成|改成)\s*(.+?)(?:[，,。；;]|并|$)",
        r"(.+?)\s*(?:替换成|换成|改成)\s*(.+?)(?:[，,。；;]|并|$)",
    ]
    source = ""
    target = ""
    for pattern in patterns:
        match = re.search(pattern, text, re.I)
        if not match:
            continue
        source = _clean_replacement_term(match.group(1))
        target = _clean_replacement_term(match.group(2))
        break
    if not source or not target:
        return {
            "reply": "请说明声音替换要把哪个词换成哪个词，例如：把 NewsBreak 换成 Local All。",
            "steps": [],
        }
    return {
        "reply": f"已识别声音替换：把 {source} 换成 {target}，确认即剪。",
        "steps": [
            {"module": "hook", "config": {"whisper_model": "base", "language": "en"}},
            {
                "module": "voice_replace",
                "config": {
                    "replacements": [{"source": source, "target": target}],
                    "synthesize": True,
                    "splice": True,
                    "provider": "elevenlabs",
                    "voice_id": voice_id,
                    "fit_to_window": True,
                    "replacement_timing_mode": "source_speech_rate",
                },
            },
        ],
    }


def _preferred_subtitle_position(text: str) -> str:
    if re.search(r"五分之三|3/5|three[_\\s-]*fifths", text, re.I):
        return "three_fifths"
    if re.search(r"五分之四|4/5|four[_\\s-]*fifths", text, re.I):
        return "four_fifths"
    subtitle_position_pattern = r"(字幕|台词|caption|subtitle)[^；。,\n]{0,28}(顶部|上方|top)"
    position_subtitle_pattern = r"(顶部|上方|top)[^；。,\n]{0,28}(字幕|台词|caption|subtitle)"
    if re.search(subtitle_position_pattern, text, re.I) or re.search(position_subtitle_pattern, text, re.I):
        return "top"
    subtitle_position_pattern = r"(字幕|台词|caption|subtitle)[^；。,\n]{0,28}(中间|居中|center|middle)"
    position_subtitle_pattern = r"(中间|居中|center|middle)[^；。,\n]{0,28}(字幕|台词|caption|subtitle)"
    if re.search(subtitle_position_pattern, text, re.I) or re.search(position_subtitle_pattern, text, re.I):
        return "center"
    subtitle_position_pattern = r"(字幕|台词|caption|subtitle)[^；。,\n]{0,28}(底部|下方|bottom)"
    position_subtitle_pattern = r"(底部|下方|bottom)[^；。,\n]{0,28}(字幕|台词|caption|subtitle)"
    if re.search(subtitle_position_pattern, text, re.I) or re.search(position_subtitle_pattern, text, re.I):
        return "bottom"
    return "four_fifths"


def _rule_based_subtitle_plan(text: str) -> dict[str, Any] | None:
    if not re.search(r"字幕|台词|caption|subtitle|highlight|高亮|描边", text, re.I):
        return None
    style = "highlight"
    if re.search(r"普通|纯白|只要白字|outline[_\\s-]*shadow", text, re.I):
        style = "outline_shadow"
    if re.search(r"drop|下落|弹入", text, re.I):
        style = "drop_highlight"
    if re.search(r"逐字|word[_\\s-]*by[_\\s-]*word", text, re.I):
        style = "word_by_word"
    if re.search(r"打字机|typewriter", text, re.I):
        style = "typewriter"
    cfg: dict[str, Any] = {
        "style": style,
        "language": "en",
        "font_size": 64,
        "font_size_ratio": 0.05,
        "font_family": "Arial, Helvetica Neue, sans-serif",
        "color": "#FFFFFF",
        "highlight_color": "#39FF5A",
        "stroke_color": "#000000",
        "stroke_width_ratio": 0.006,
        "words_per_page": 4,
        "uppercase": bool(re.search(r"大写|全大写|uppercase|all caps", text, re.I)),
        "position": _preferred_subtitle_position(text),
        "bg_box": bool(re.search(r"黑底|底色|背景色块", text)),
    }
    steps: list[dict[str, Any]] = [{"module": "subtitle", "config": cfg}]
    cta = _rule_based_cta_plan(text, require_intent=False)
    if cta is not None and cta.get("steps"):
        steps.extend(cta["steps"])
    return {
        "reply": "已识别高亮描边英文字幕" + ("和结尾落地页" if len(steps) > 1 else "") + "，确认即剪。",
        "steps": steps,
    }


def _build_default_subtitle_step(text: str) -> dict[str, Any]:
    style = "highlight"
    if re.search(r"普通|纯白|只要白字|outline[_\s-]*shadow", text, re.I):
        style = "outline_shadow"
    if re.search(r"drop|下落|弹入", text, re.I):
        style = "drop_highlight"
    return {
        "module": "subtitle",
        "config": {
            "style": style,
            "language": "en",
            "font_size": 64,
            "font_size_ratio": 0.05,
            "font_family": "Arial, Helvetica Neue, sans-serif",
            "color": "#FFFFFF",
            "highlight_color": "#39FF5A",
            "stroke_color": "#000000",
            "stroke_width_ratio": 0.006,
            "words_per_page": 4,
            "uppercase": bool(re.search(r"大写|全大写|uppercase|all caps", text, re.I)),
            "position": _preferred_subtitle_position(text),
            "bg_box": bool(re.search(r"黑底|底色|背景色块", text)),
        },
    }


def _build_default_person_pip_step(text: str) -> dict[str, Any] | None:
    if _negates_person_matting(text):
        return None
    if not re.search(r"人像抠图|人物抠图|抠像", text):
        return None
    if not re.search(r"画中画|PIP|叠加", text, re.I):
        return None
    asset = next((m.group(0) for m in _ASSET_RE.finditer(text)), "")
    if not asset:
        return None
    return {
        "module": "pip_overlay",
        "config": {
            "overlays": [
                {
                    "video_path": asset,
                    "start": 5.0,
                    "end": 11.0,
                    "position": _preferred_corner(text) or "bottom_left",
                    "width_ratio": 0.62,
                    "margin": 0,
                    "volume": 0.0,
                    "person_matting": True,
                    "matting_crop_bottom_ratio": 0.22,
                }
            ],
            "crf": 18,
        },
    }


def _build_default_plain_pip_step(text: str) -> dict[str, Any] | None:
    if re.search(r"人像抠图|人物抠图|抠像", text) and not _negates_person_matting(text):
        return None
    if not re.search(r"普通画中画|普通PIP|画中画|PIP|小窗", text, re.I):
        return None
    asset = next((m.group(0) for m in _ASSET_RE.finditer(text)), "")
    if not asset:
        return None
    return {
        "module": "pip_overlay",
        "config": {
            "overlays": [
                {
                    "video_path": asset,
                    "start": 5.0,
                    "end": 11.0,
                    "position": _preferred_corner(text) or "top_right",
                    "width_ratio": 0.33,
                    "margin": 0,
                    "volume": 0.0,
                    "person_matting": False,
                }
            ],
            "crf": 18,
        },
    }


def _rule_based_combo_plan(text: str) -> dict[str, Any] | None:
    wants_pov = bool(re.search(r"POV|FOV|第一人称|钩子", text, re.I))
    wants_cta = bool(re.search(r"CTA|落地页|尾板|结尾|landing|end\s*card", text, re.I))
    wants_voice = (not wants_cta) and bool(re.search(r"声音替换|词替换|替换成|换成|改成|换声", text, re.I))
    wants_subtitle = bool(re.search(r"加字幕|字幕|台词|caption|subtitle|highlight|高亮|描边", text, re.I))
    wants_person_pip = (not _negates_person_matting(text)) and bool(re.search(r"人像抠图|人物抠图|抠像", text)) and bool(re.search(r"画中画|PIP|叠加", text, re.I))
    wants_plain_pip = (not wants_person_pip) and bool(re.search(r"普通画中画|普通PIP|画中画|PIP|小窗", text, re.I))
    wants_pip = wants_person_pip or wants_plain_pip
    trim = _rule_based_trim_plan(text)
    wants_trim = bool(trim and trim.get("steps"))
    sticker = _rule_based_sticker_plan(text)
    wants_sticker = bool(sticker and sticker.get("steps"))
    if sum(bool(x) for x in (wants_trim, wants_pov, wants_voice, wants_subtitle, wants_pip, wants_sticker, wants_cta)) < 2:
        return None

    steps: list[dict[str, Any]] = []
    if wants_trim and trim is not None:
        for step in trim.get("steps", []):
            _append_unique_step(steps, step)

    needs_hook = wants_pov or wants_voice or wants_subtitle
    if needs_hook:
        steps.append({"module": "hook", "config": {"whisper_model": "base", "language": "en"}})

    if wants_voice:
        voice = _rule_based_voice_replace_plan(text)
        if voice is not None:
            for step in voice.get("steps", []):
                if step.get("module") == "hook" and any(s.get("module") == "hook" for s in steps):
                    continue
                steps.append(step)

    if wants_pip:
        pip_step = _build_default_person_pip_step(text) if wants_person_pip else _build_default_plain_pip_step(text)
        if pip_step is not None:
            steps.append(pip_step)

    if wants_sticker and sticker is not None:
        for step in sticker.get("steps", []):
            _append_unique_step(steps, step)

    if wants_subtitle:
        steps.append(_build_default_subtitle_step(text))

    if wants_cta:
        cta = _rule_based_cta_plan(text)
        if cta is not None:
            for step in cta.get("steps", []):
                _append_unique_step(steps, step)

    if wants_pov:
        steps.extend([
            {"module": "pov_generate", "config": {"language": "en", "start": 0.0, "end": 3.0, "count": 1}},
            {
                "module": "pov_overlay",
                "config": {
                    "source": "generated",
                    "variant": "bubble",
                    "font_size_ratio": 0.045,
                    "max_width_ratio": 0.88,
                    "crf": 18,
                },
            },
        ])

    if len(steps) <= 1:
        return None
    labels = []
    if wants_trim:
        labels.append("裁剪")
    if wants_pov:
        labels.append("POV钩子")
    if wants_voice:
        labels.append("声音替换")
    if wants_subtitle:
        labels.append("字幕")
    if wants_pip:
        labels.append("人像抠图画中画" if wants_person_pip else "普通画中画")
    if wants_sticker:
        labels.append("贴纸")
    if wants_cta:
        labels.append("CTA落地页")
    return {"reply": f"已识别组合剪辑：{' + '.join(labels)}，确认即剪。", "steps": steps}


def _append_unique_step(steps: list[dict[str, Any]], step: dict[str, Any]) -> None:
    if step.get("module") == "hook" and any(s.get("module") == "hook" for s in steps):
        return
    if step.get("module") in {"effects", "transitions"}:
        existing = next((s for s in steps if s.get("module") == step.get("module")), None)
        if existing is not None:
            key = "triggers" if step.get("module") == "effects" else "transitions"
            existing_cfg = existing.setdefault("config", {})
            step_cfg = step.get("config") or {}
            if isinstance(existing_cfg, dict) and isinstance(step_cfg, dict):
                existing_cfg.setdefault(key, [])
                if isinstance(existing_cfg.get(key), list) and isinstance(step_cfg.get(key), list):
                    for item in step_cfg[key]:
                        if item not in existing_cfg[key]:
                            existing_cfg[key].append(item)
                for cfg_key, cfg_val in step_cfg.items():
                    if cfg_key != key and cfg_key not in existing_cfg:
                        existing_cfg[cfg_key] = cfg_val
            return
    steps.append(step)


def _wants_visual_effect(text: str) -> bool:
    if re.search(r"画面特效|视觉特效|画面转场效果|转场效果|加特效", text, re.I):
        return True
    if re.search(r"抖动|震动|猛推|冲击放大|缩放|闪烁|模糊|暗角|色差|扫描线|故障|胶片|颗粒|flash|shake|zoom|flicker|glitch|grain|crt|chroma", text, re.I):
        return True
    return bool(re.search(r"闪白(?!转场)", text))


def _rule_based_mixed_action_plan(text: str) -> dict[str, Any] | None:
    steps: list[dict[str, Any]] = []
    labels: list[str] = []
    notes: list[str] = []
    segments = [s.strip() for s in re.split(r"[；;\n]+", text) if s.strip()]

    combo = _rule_based_combo_plan(text)
    if combo is not None:
        for step in combo.get("steps", []):
            _append_unique_step(steps, step)
        labels.append("组合通用动作")
    else:
        trim = _rule_based_trim_plan(text)
        if trim is not None and trim.get("steps"):
            for step in trim.get("steps", []):
                _append_unique_step(steps, step)
            labels.append("裁剪")

        voice = _rule_based_voice_replace_plan(text)
        if voice is not None and voice.get("steps"):
            for step in voice.get("steps", []):
                _append_unique_step(steps, step)
            labels.append("声音替换")

        if re.search(r"加字幕|字幕|台词|caption|subtitle|highlight|高亮|描边", text, re.I):
            _append_unique_step(steps, _build_default_subtitle_step(text))
            labels.append("字幕")

        person_pip = _build_default_person_pip_step(text)
        plain_pip = _build_default_plain_pip_step(text) if person_pip is None else None
        if person_pip is not None:
            _append_unique_step(steps, person_pip)
            labels.append("人像抠图画中画")
        elif plain_pip is not None:
            _append_unique_step(steps, plain_pip)
            labels.append("普通画中画")

        sticker = _rule_based_sticker_plan(text)
        if sticker is not None and sticker.get("steps"):
            for step in sticker.get("steps", []):
                _append_unique_step(steps, step)
            labels.append("贴纸")

        cta = _rule_based_cta_plan(text)
        if cta is not None and cta.get("steps"):
            for step in cta.get("steps", []):
                _append_unique_step(steps, step)
            labels.append("CTA落地页")

    for segment in segments:
        transition_sfx = _rule_based_transition_sfx_plan(segment)
        if transition_sfx is not None and transition_sfx.get("steps"):
            for step in transition_sfx.get("steps", []):
                _append_unique_step(steps, step)
            labels.append("转场音效")

        if _wants_visual_effect(segment):
            effect = _rule_based_effect_plan(segment)
            if effect is not None and effect.get("steps"):
                for step in effect.get("steps", []):
                    _append_unique_step(steps, step)
                labels.append("转场效果")

    audio_mix = _rule_based_audio_mix_plan(text)
    if audio_mix is not None:
        if audio_mix.get("steps"):
            for step in audio_mix.get("steps", []):
                _append_unique_step(steps, step)
            labels.append("音频")
        else:
            notes.append(audio_mix.get("reply") or "音频动作需要先上传素材")

    lipsync = _rule_based_lipsync_plan(text)
    if lipsync is not None and not lipsync.get("steps"):
        notes.append(lipsync.get("reply") or "唇形矫正需要先启用 lip_sync 模块")

    has_multi_effects = any(
        step.get("module") == "effects" and len(((step.get("config") or {}).get("triggers") or [])) > 1
        for step in steps
    )
    has_multi_transitions = any(
        step.get("module") == "transitions" and len(((step.get("config") or {}).get("transitions") or [])) > 1
        for step in steps
    )
    if len(steps) <= 1 and not has_multi_effects and not has_multi_transitions:
        return None
    reply = f"已识别混合剪辑：{' + '.join(dict.fromkeys(labels))}，确认即剪。"
    if notes:
        reply += " " + "；".join(notes)
    return {"reply": reply, "steps": steps}


def _rule_based_cta_plan(text: str, *, require_intent: bool = True) -> dict[str, Any] | None:
    if require_intent and not re.search(r"CTA|落地页|尾板|结尾|landing|end\\s*card", text, re.I):
        return None
    asset_pattern = _ASSET_RE.pattern
    asset = ""
    for pattern in [
        rf"(?:结尾拼这个落地页|替换结尾落地页|换CTA|换落地页|CTA落地页|落地页素材|landing)[^。；,，\n]*?({asset_pattern})",
        rf"({asset_pattern})[^。；,，\n]*?(?:CTA|落地页|尾板|landing)",
    ]:
        match = re.search(pattern, text, re.I)
        if match:
            asset = match.group(1)
            break
    if not asset:
        asset = next((m.group(0) for m in _ASSET_RE.finditer(text)), "")
    if not asset:
        if not require_intent:
            return None
        return {
            "reply": "要拼接结尾落地页的话，请先上传或提供落地页视频/图片素材路径。",
            "steps": [],
        }
    duration = 3.0
    duration_patterns = [
        r"(?:替换|换掉|换尾|replace)[^。；,，\n]*?(\d+(?:\.\d+)?)\s*秒",
        r"(?:结尾|最后|尾部|末尾)\s*(\d+(?:\.\d+)?)\s*秒",
        r"(\d+(?:\.\d+)?)\s*秒[^。；,，\n]*(?:落地页|尾板|CTA|landing)",
        r"(?:落地页|尾板|CTA|landing)[^。；,，\n]*?(?:持续|时长|duration)\s*(\d+(?:\.\d+)?)\s*秒",
    ]
    for pattern in duration_patterns:
        match = re.search(pattern, text, re.I)
        if match:
            duration = float(match.group(1))
            break
    mode = "replace" if re.search(r"替换|换掉|替掉|换尾|replace", text, re.I) else "append"
    action_label = "替换结尾落地页" if mode == "replace" else "结尾拼落地页"
    return {
        "reply": f"已识别{action_label}，从落地页开始不再显示字幕，确认即剪。",
        "steps": [
            {
                "module": "cta_overlay",
                "config": {
                    "tail_replace": {"asset_path": asset, "duration_s": duration, "mode": mode},
                    "crf": 18,
                },
            }
        ],
    }


def _normalize_pip_overlay_config(cfg: dict[str, Any], *texts: str) -> dict[str, Any]:
    overlays = cfg.get("overlays")
    if not isinstance(overlays, list):
        return cfg
    corner_positions = {"top_left", "top_right", "bottom_left", "bottom_right"}
    for overlay in overlays:
        if not isinstance(overlay, dict) or not overlay.get("person_matting"):
            continue
        pos = overlay.get("position")
        preferred = _preferred_corner(*texts)
        if preferred:
            overlay["position"] = preferred
        elif pos not in corner_positions:
            overlay["position"] = "bottom_left"
        overlay["volume"] = 0.0
        if not overlay.get("width_ratio"):
            overlay["width_ratio"] = 0.62
        overlay["margin"] = 0
        if not isinstance(overlay.get("start"), (int, float)):
            overlay["start"] = 3.0
        if not isinstance(overlay.get("end"), (int, float)):
            overlay["end"] = 9.0
    return cfg


def _rule_based_edit_plan(text: str) -> dict[str, Any] | None:
    mixed = _rule_based_mixed_action_plan(text)
    if mixed is not None:
        return mixed
    combo = _rule_based_combo_plan(text)
    if combo is not None:
        return combo
    voice_replace = _rule_based_voice_replace_plan(text)
    if voice_replace is not None:
        return voice_replace
    lipsync = _rule_based_lipsync_plan(text)
    if lipsync is not None:
        return lipsync
    transition_sfx = _rule_based_transition_sfx_plan(text)
    if transition_sfx is not None:
        return transition_sfx
    effect = _rule_based_effect_plan(text)
    if effect is not None:
        return effect
    audio_mix = _rule_based_audio_mix_plan(text)
    if audio_mix is not None:
        return audio_mix
    trim = _rule_based_trim_plan(text)
    if trim is not None:
        return trim
    sticker = _rule_based_sticker_plan(text)
    if sticker is not None:
        return sticker
    cta = _rule_based_cta_plan(text)
    wants_subtitle = bool(re.search(r"加字幕|加.*字幕|台词|caption|subtitle|highlight|高亮|描边", text, re.I))
    only_mentions_no_subtitle = bool(re.search(r"落地页[^。；,，]*不加字幕|落地页[^。；,，]*不要字幕|从落地页开始[^。；,，]*不再显示字幕", text, re.I))
    if cta is not None and (not wants_subtitle or only_mentions_no_subtitle):
        return cta
    subtitle = _rule_based_subtitle_plan(text)
    if subtitle is not None and not re.search(r"画中画|PIP|叠加|人像抠图|人物抠图|抠像", text, re.I):
        return subtitle
    plain_pip = _build_default_plain_pip_step(text)
    if plain_pip is not None:
        return {"reply": "已识别普通画中画：默认右上角、比例0.33、从第5秒到第11秒，确认即剪。", "steps": [plain_pip]}
    if not re.search(r"人像抠图|人物抠图|抠像", text):
        return None
    if not re.search(r"画中画|PIP|叠加", text, re.I):
        return None
    asset = next((m.group(0) for m in _ASSET_RE.finditer(text)), "")
    if not asset:
        return None
    position = _preferred_corner(text) or "bottom_left"
    width = 0.62
    overlay: dict[str, Any] = {
        "video_path": asset,
        "start": 5.0,
        "end": 11.0,
        "position": position,
        "width_ratio": width,
        "margin": 0,
        "volume": 0.0,
        "person_matting": True,
    }
    steps: list[dict[str, Any]] = [
        {"module": "pip_overlay", "config": {"overlays": [overlay], "crf": 18}},
    ]
    if re.search(r"字幕|caption|subtitle", text, re.I):
        style = "outline_shadow" if re.search(r"厚黑|黑描边|plain|普通|白字", text, re.I) else "highlight"
        cfg: dict[str, Any] = {
            "style": style,
            "language": "en" if re.search(r"英文|英语|口播|en\\b", text, re.I) else None,
            "font_size": 64,
            "color": "#FFFFFF",
            "stroke_color": "#000000",
            "stroke_width": 12 if style == "outline_shadow" else 10,
            "words_per_page": 4,
            "uppercase": bool(re.search(r"大写|全大写|uppercase|all caps", text, re.I)),
            "position": "bottom",
            "bg_box": False,
        }
        steps.append({"module": "subtitle", "config": {k: v for k, v in cfg.items() if v is not None}})
    return {
        "reply": "人像抠图大号画中画（四角贴片）+ 英文口播字幕，确认即剪",
        "steps": steps,
    }


def _avoid_large_person_pip(steps: list[dict[str, Any]]) -> list[dict[str, Any]]:
    avoid_regions: list[dict[str, float | None]] = []
    for step in steps:
        if step.get("module") != "pip_overlay":
            continue
        cfg = step.get("config")
        overlays = cfg.get("overlays") if isinstance(cfg, dict) else None
        if not isinstance(overlays, list):
            continue
        for overlay in overlays:
            if not isinstance(overlay, dict) or not overlay.get("person_matting"):
                continue
            position = overlay.get("position")
            if position not in {"bottom_left", "bottom_right"}:
                continue
            width = overlay.get("width_ratio")
            if isinstance(width, (int, float)) and width >= 0.55:
                start = overlay.get("start", 0)
                end = overlay.get("end")
                avoid_regions.append({
                    "start": float(start) if isinstance(start, (int, float)) else 0.0,
                    "end": float(end) if isinstance(end, (int, float)) else None,
                    "position_ratio": 0.5,
                })
    if not avoid_regions:
        return steps
    for step in steps:
        if step.get("module") == "subtitle" and isinstance(step.get("config"), dict):
            existing = step["config"].get("avoid_regions")
            merged = existing if isinstance(existing, list) else []
            step["config"] = {**step["config"], "avoid_regions": [*merged, *avoid_regions]}
    return steps


def build_module_spec(configs: dict[str, type[BaseModel]], panel: set[str]) -> str:
    """One line per editable module: name + key config fields (required marked).

    Built from the live pydantic schemas so it can never drift from what the
    pipeline actually accepts.
    """
    lines: list[str] = []
    for name in sorted(configs):
        if name not in panel or name in _PLANNER_EXCLUDE or name in _PLANNER_HIDDEN_ALIASES:
            continue
        schema = configs[name].model_json_schema()
        props = schema.get("properties", {})
        required = set(schema.get("required", []))
        if name in _TRIGGER_MODULES:
            required.add("triggers")
        keys = [k for k in props if k not in _INTERNAL_CFG][:10]
        rendered = ", ".join(f"{k}(必填)" if k in required else k for k in keys)
        lines.append(f"- {name}: config {rendered or '(无)'}")
    return "可用剪辑模块（steps 按顺序执行）：\n" + "\n".join(lines)


# Intent mappings + exact config shapes ported from the studio frontend agent so
# colloquial requests map onto the right module with field names the pydantic
# configs actually accept. Kept here (server) as the single source of truth.
_INTENT_RULES = """常见意图 → 模块（module 名必须完全一致，禁止臆造）：
- 裁剪/截取/只要某段/掐头去尾 → trim
- 字幕/台词/高亮/描边/逐字/打字机/顶部大字/glitch故障字/黑底粉字/字幕位置(顶部·居中·五分之三·五分之四) → subtitle
- POV/FOV钩子/POV贴纸/第一人称钩子文案 → pov_overlay
- BGM/背景音乐/独立音效文件 → audio_mix；woosh/嗖/叮/匕首 等内置音效 → transitions 的 sfx
- 转场/切换/推进/拉远/闪黑/闪白/前后对比/划像wipe擦除/溶解·淡入淡出·渐隐/滑动 → transitions
- 声音替换/词替换/把A词换成B词/把某句话换成另一句话/换声 → voice_replace；唇形矫正/嘴型同步/对口型 → 目前没有标准模块,不要臆造 module,只在 reply 说明需先启用 lip_sync 模块
- 空镜/B-roll/插入素材画面 → broll_overlay
- 画中画/PIP/右下角小窗/叠加一个视频 → pip_overlay；人像抠图/人物抠图/人像画中画 → pip_overlay 且配置 person_matting:true；绿幕/蓝幕/绿幕抠像/色键抠像 → pip_overlay 且配置 chroma_key
- 警告贴纸/惊恐贴纸/贴纸图片/素材贴纸/九宫格贴纸 → sticker_overlay
- 定点特效（闪白/抖动/电视扫描/glitch故障/film_grain胶片颗粒/zoom放大缩小）→ effects
- 结尾拼落地页/贴片尾板 → cta_overlay 的 tail_replace 且 mode:"append"（仅当用户给了落地页文件路径,否则别生成）；明确说换尾/替换尾部时才用 mode:"replace"
- 调色/校色/暖色/冷色/电影感/黑白/提饱和/调亮度对比度 → color
- 防抖/稳定/画面太抖 → stabilize
- 降噪/去噪点/去杂音/画面噪点/背景嗡嗡声 → denoise
- 调音量/声音大点/小点/静音/响度归一 → volume
- 去口头禅/去 filler/去"嗯啊那个就是"/口水词 → filler_removal
- 去静音/去停顿/压节奏/删空白/紧凑一点 → silence_removal
- 镜头替换/把某段画面换成素材/定时换镜/某秒到某秒用这个片段盖住 → shot_replace

各模块 config 形状（字段名必须完全一致，否则引擎校验失败）：
- trim: segments=[{start:秒, end:秒}]（保留这些区间，end 省略=到结尾）
- subtitle: style:"highlight|word_by_word|typewriter|pop_on|karaoke|outline_shadow|gradient|neon_glow|viral_highlight|word_pop_highlight|drop_highlight|glitch_text"; color/highlight_color/font_size/words_per_page；用户说大写/全大写/uppercase/all caps 时设 uppercase:true；drop/下落弹入关键词用 drop_highlight；描边 stroke_width(px,如40)/stroke_color(默认"#000000")；黑底色块 bg_box:true+bg_caption_color(默认"#000000",配 color 设粉色=黑底粉字)；竖向位置 position:"bottom|center|top|three_fifths|four_fifths"；局部避让贴片用 avoid_regions=[{start:秒,end:秒或省略,position_ratio:0.5}],只在该时间段上移到屏幕二分之一,结束后回 position；POV/钩子不要写入 subtitle.pov_text,必须使用 pov_overlay
- effects: triggers=[{effect:"flash|shake|zoom|zoom_punch|flicker|blur_pulse|vignette_pulse|chroma_glitch|crt_scanline|glitch|film_grain", match:{time_ranges:[{start:秒,end:秒}]}}]（按台词触发改 match.words=[...]；zoom=放大缩小来回,zoom_punch=单向猛推,film_grain=胶片颗粒）
- transitions: transitions=[{at:秒, transition:"push|push_ii|zoom_out|flash_black|flash_black_ii|before_after_ii|flash_white|wipe|dissolve|slide", sfx:"woosh|ding|swish|swish_swish|dagger|slash"(不要转场音效就**省略 sfx 字段**,别写 "none")}]（内置转场音效在这里，无需文件）
- audio_mix: bgm={asset_path:"<音频文件路径>", volume:0~1}; sfx=[{at:秒, asset_path:"<音频文件路径>", volume:0~1}]; original_volume:0~2。⚠ audio_mix 的 bgm/sfx 必须有音频文件路径；用户只说"加woosh"没给文件→那是转场内置音效，走 transitions.sfx，绝不要塞进 audio_mix.sfx。用户说"加上传的BGM/背景音乐,压低原声/原声几乎听不到"时,必须设 bgm.volume=0.75~0.9 且 original_volume=0~0.08；不要把 bgm.volume 误设成 0.05
- voice_replace: replacements=[{source:"原词", target:"目标词"}]; synthesize:true; splice:true; reference_audio:"<参考音频文件路径,可选>"; provider:"http|elevenlabs|say|adapter"; voice_id:"<授权声音id,可选>"。默认语义是把转写里的 source 词/短语替换成 target 词/短语,只替换命中的声音片段,不是整段替换音频；默认用 provider:"elevenlabs",voice_id:"JBFqnCBsd6RMkjVDRZzb",不要把 API key 写进 config；用户明确给新 voice_id 时才替换 voice_id。用户没有明确说参考音频/克隆音色时,不要要求 reference_audio。本地无外部 TTS 时可用 provider:"say" 跑通词替换,但它不是音色克隆。必须有明确 source 和 target 才生成 step；如果用户只说“声音替换”但没说把什么换成什么,在 reply 问清楚,不要生成无效 voice_replace
- broll_overlay: brolls=[{asset_path:"<文件>", start:秒, end:秒, mode:"full_screen|pip"}]
- pip_overlay: overlays=[{video_path:"<画中画视频文件>", start:秒, end:秒, position:"top_left|top_right|top_center|bottom_left|bottom_right|bottom_center|center", width_ratio:0~1, margin:像素, volume:0~1, person_matting:true, chroma_key:{color:"#00FF00", similarity:0.30, blend:0.10}}]。用户说人像抠图/人物抠图时必须加 person_matting:true，不要加 chroma_key；人像抠图若用户没指定大小,默认按买量爆款贴片处理: width_ratio=0.62, margin=0, position="bottom_left"；用户说参考模板/爆款网感/大画中画/不要太小/放大两倍,给 width_ratio=0.62 且 margin=0；用户明确说绿幕/蓝幕/色键抠像时才加 chroma_key；用户说随机位置时只能从 top_left/top_right/bottom_left/bottom_right 四个角里任选一个,优先 bottom_left 或 bottom_right,不要用 bottom_center/center；没说时间默认 start=5,end=11；只要文本里出现 /tmp/...、/uploads/...、file://... 或 http(s)://... 这类素材路径/URL，就视为已经给了素材，必须原样填入 video_path，不要再说"需要上传绿幕视频"
- sticker_overlay: stickers=[{asset_path:"<贴纸图片文件>", start:秒, end:秒, grid_position:"top_left|top_center|top_right|middle_left|center|middle_right|bottom_left|bottom_center|bottom_right", width_ratio:0~1, height_ratio:0~1, opacity:0~1, rotation_deg:角度}]。贴纸必须用用户上传的图片/素材路径；没有素材路径就不要生成 step,在 reply 提示先上传贴纸素材。位置按九宫格映射：左上/右上/左下/右下/居中等转成 grid_position；没说位置默认 top_right；没说大小默认 width_ratio=0.333,height_ratio=0.333（面积约九分之一屏）；没说时间默认 start=0,end=3
- pov_overlay: povs=[{text:"POV: ...", start:秒, end:秒或省略, position:"auto|top|middle|bottom", stickers:["warning"|"danger"|"cry"|"thief"|"awkward_smile"]}]；source:"config"。POV 文案要直接用用户给的文案；没给具体时间默认 start=0,end=3；惊恐/警告类可加 warning/danger sticker
- cta_overlay: tail_replace={asset_path:"<落地页文件>", duration_s:秒, mode:"append|replace"}（结尾拼接默认 append；明确换尾才 replace；贴纸 triggers 需外部图片素材,规划器无法生成,禁止输出 triggers）
- color: preset:"none|warm|cool|vivid|bw|cinematic"; brightness:-1~1; contrast:0~3; saturation:0~3; gamma:0.1~3（黑白=preset:bw；电影感=cinematic；提饱和=vivid 或 saturation>1）
- stabilize: shakiness:1~10(画面越抖给越大); smoothing:整数(默认10); zoom:-5~5(放大裁掉抖动黑边,可省)
- denoise: target:"video|audio|both"; strength:0~1（去画面噪点=video，去背景杂音=audio，都去=both）
- volume: volume:0~4(1=不变,0=静音,1.5=放大,需有音轨); normalize:true(响度归一,忽略 volume)
- filler_removal: fillers:[词表,可省用默认]; padding_ms:50(切口留白)（转写驱动,自动删口头禅,无需用户给时间）
- silence_removal: max_gap_s:0.6(超过即视为静音); keep_pad_s:0.15(两侧留白); trim_edges:true（转写驱动,自动压停顿）
- shot_replace: replacements:[{start:秒, end:秒, asset_path:"<素材视频/图片文件>"}]; keep_main_audio:true（把主视频该时段画面全屏换成素材,保留原声;素材必须有文件路径,没给就在 reply 说明）

硬规则：
1) 只能用上面列出的模块，字段名完全一致。
2) effects 必须有 triggers，否则引擎判 no-op 失败。
3) 多个操作=多个 step，按用户顺序排：先裁剪→再特效→再字幕。
   transitions/effects 的时间(at/time_ranges)必须是**非负具体秒数**；
   用户说"结尾/末尾/开头"又没给秒数时，给一个合理正数(如开头≈0.5、结尾用较大正数如 30)
   或在 reply 问清楚，**绝不用负数**(会被引擎拒)。
4) 需要素材文件（落地页/B-roll/BGM/音效文件/画中画视频/贴纸图片）时，只有用户给了路径/URL 才发对应 step 或字段；没给就在 reply 说明缺素材，其余能做的照常出 steps。"""


def build_system_prompt(module_spec: str) -> str:
    return (
        "你是 video_agent 的后期剪辑规划器。把用户的自然语言剪辑请求转成"
        "可执行的「编辑单」module steps。\n"
        "只输出一个 JSON 对象，无 markdown、无解释。结构：\n"
        '{"reply":"<简短中文，说明你打算怎么剪>","steps":[{"module":"subtitle","config":{...}}]}\n'
        "steps 为空数组 = 没有可执行操作（在 reply 说明原因）。\n\n"
        + module_spec
        + "\n\n"
        + _INTENT_RULES
    )


def _extract_json(text: str) -> dict[str, Any]:
    text = (text or "").strip()
    text = re.sub(r"^```(?:json)?\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, flags=re.S)
        if not match:
            raise
        payload = json.loads(match.group(0))
    if not isinstance(payload, dict):
        raise ValueError("planner response must be a JSON object")
    return payload


def plan_module_steps(
    text: str,
    provider: ChatProvider,
    configs: dict[str, type[BaseModel]],
    panel: set[str],
) -> dict[str, Any]:
    """LLM → ``{"reply", "steps":[{"module","config"}]}`` (unvalidated steps).

    Raising is left to the caller to translate into an HTTP-friendly error; the
    caller also validates each step's config against ``configs``.
    """
    fast = _rule_based_edit_plan(text)
    if fast is not None:
        fast["steps"] = _avoid_large_person_pip(fast["steps"])
        return fast

    module_spec = build_module_spec(configs, panel)
    raw = provider.complete(
        [
            {"role": "system", "content": build_system_prompt(module_spec)},
            {"role": "user", "content": text},
        ],
        temperature=0.2,
        max_tokens=1600,
    )
    payload = _extract_json(raw)
    steps_in = payload.get("steps")
    steps: list[dict[str, Any]] = []
    if isinstance(steps_in, list):
        for item in steps_in:
            if isinstance(item, dict) and isinstance(item.get("module"), str):
                cfg = item.get("config")
                steps.append({"module": item["module"], "config": cfg if isinstance(cfg, dict) else {}})
    reply = payload.get("reply") if isinstance(payload.get("reply"), str) else ""

    # Hard backstop: even if the LLM ignores the prompt, never let steps that
    # require an asset the *text* planner cannot supply reach the pipeline — they
    # crash later with "asset not found". Drop them and explain in the reply.
    kept: list[dict[str, Any]] = []
    dropped: list[str] = []
    for step in steps:
        mod, cfg = step["module"], step["config"]
        if mod in _PLANNER_EXCLUDE:
            dropped.append(f"{mod}（需上传绿幕视频，规划器无法自动生成）")
            continue
        if mod in {"cta_overlay", "cat_overlay"} and isinstance(cfg, dict) and cfg.get("triggers"):
            # Sticker triggers need an external image asset — keep only tail_replace.
            cfg = {k: v for k, v in cfg.items() if k != "triggers"}
            step["config"] = cfg
            if not cfg.get("tail_replace"):
                dropped.append("cta_overlay 贴纸（需上传贴纸图片）")
                continue
        if _config_has_placeholder(cfg):
            dropped.append(f"{mod}（缺素材文件，需你提供路径/URL）")
            continue
        if mod == "pip_overlay" and isinstance(cfg, dict):
            step["config"] = _normalize_pip_overlay_config(cfg, text)
        kept.append(step)
    steps = kept
    if dropped:
        note = "已跳过：" + "；".join(dropped) + "。这些需先上传对应素材再试。"
        reply = f"{reply}（{note}）" if reply else note

    steps = _avoid_large_person_pip(steps)
    return {"reply": reply, "steps": steps}
