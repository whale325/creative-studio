"""Deterministic POV text generation from transcript context."""

from __future__ import annotations

import re

from pydantic import BaseModel, Field

from src.video_agent.core.context.media_context import Transcript
from src.video_agent.modules.generate.pov.config import PovGenerateConfig


class GeneratedPov(BaseModel):
    text: str
    start: float
    end: float | None = None
    position: str = "auto"
    stickers: list[str] = Field(default_factory=list)
    reason: str = "rule_based"


class PovPlan(BaseModel):
    style: str
    language: str
    povs: list[GeneratedPov]


def _clean_words(transcript: Transcript | None) -> list[str]:
    if transcript is None:
        return []
    words = []
    for word in transcript.words:
        cleaned = re.sub(r"[^A-Za-z0-9]+", "", word.word).lower()
        if cleaned:
            words.append(cleaned)
    return words


def _infer_language(transcript: Transcript | None, cfg: PovGenerateConfig) -> str:
    """Resolve POV language from video transcript first, config second."""
    if transcript is not None:
        language = (transcript.language or "").lower()
        if language.startswith(("zh", "cn", "cmn", "yue")):
            return "zh"
        if language.startswith("en"):
            return "en"

        text = transcript.text or " ".join(word.word for word in transcript.words)
        cjk_count = len(re.findall(r"[\u4e00-\u9fff]", text))
        latin_count = len(re.findall(r"[A-Za-z]", text))
        if cjk_count or latin_count:
            return "zh" if cjk_count > latin_count else "en"

    if cfg.language != "auto":
        return cfg.language
    return "en"


def _infer_style(words: list[str], cfg: PovGenerateConfig) -> str:
    if cfg.style != "auto":
        return cfg.style
    word_set = set(words)
    if {"free", "deal", "coupon", "offer", "download"} & word_set:
        return "deal_alert"
    if {"crime", "danger", "alert", "safety", "warning"} & word_set:
        return "safety_alert"
    if {"news", "breaking", "report", "local"} & word_set:
        return "news_alert"
    return "short_drama_ad"


def _templates(style: str, language: str) -> list[tuple[str, list[str]]]:
    if language == "zh":
        mapping = {
            "deal_alert": [
                ("你又差点错过附近的免费福利", ["cry", "warning"]),
                ("这次有人比群聊更早看到优惠", ["awkward_smile"]),
                ("一个提醒，直接省掉到处翻信息", ["warning"]),
            ],
            "safety_alert": [
                ("你刚看到家附近的安全提醒", ["warning", "danger"]),
                ("这条消息早一点看到就不一样", ["danger"]),
                ("本地风险不该等别人转发才知道", ["warning"]),
            ],
            "news_alert": [
                ("本地消息突然变得和你有关", ["warning"]),
                ("你以为是新闻，其实就在附近", ["awkward_smile"]),
                ("这个提醒比刷到热搜更有用", ["warning"]),
            ],
            "short_drama_ad": [
                ("你以为只是小事，结果刚好用上", ["awkward_smile"]),
                ("别人已经开始用提醒省时间了", ["warning"]),
                ("这一步慢了，就又错过一次", ["cry"]),
            ],
        }
    else:
        mapping = {
            "deal_alert": [
                ("You almost missed another free local deal", ["cry", "warning"]),
                ("One alert found it before everyone else", ["awkward_smile"]),
                ("No group chat caught this one in time", ["warning"]),
            ],
            "safety_alert": [
                ("You just saw a safety alert near your block", ["warning", "danger"]),
                ("This is the kind of update you want early", ["danger"]),
                ("Local risk should not depend on a repost", ["warning"]),
            ],
            "news_alert": [
                ("The local update suddenly became personal", ["warning"]),
                ("It looked like news until it was nearby", ["awkward_smile"]),
                ("One notification made the whole story matter", ["warning"]),
            ],
            "short_drama_ad": [
                ("You thought it was random until it helped", ["awkward_smile"]),
                ("Everyone else found out after the moment passed", ["cry"]),
                ("This is where one small alert saves the day", ["warning"]),
            ],
        }
    return mapping.get(style, mapping["short_drama_ad"])


def _with_prefix(prefix: str, text: str) -> str:
    prefix = prefix.strip()
    if not prefix:
        return text
    return f"{prefix} {text}"


def build_pov_plan(transcript: Transcript | None, cfg: PovGenerateConfig) -> PovPlan:
    words = _clean_words(transcript)
    style = _infer_style(words, cfg)
    language = _infer_language(transcript, cfg)
    templates = _templates(style, language)
    povs: list[GeneratedPov] = []
    for index in range(cfg.count):
        text, default_stickers = templates[index % len(templates)]
        start = cfg.start + index * cfg.segment_seconds
        end = cfg.end if cfg.count == 1 and cfg.end is not None else start + cfg.segment_seconds
        povs.append(
            GeneratedPov(
                text=_with_prefix(cfg.prefix, text),
                start=start,
                end=end,
                position="auto",
                stickers=cfg.stickers or default_stickers,
                reason=f"style:{style}",
            )
        )
    return PovPlan(style=style, language=language, povs=povs)
