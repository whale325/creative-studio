"""Pure CAT script builder.

The default builder is deterministic and deliberately modest: it gives the
pipeline a real artifact today, while the module can accept an injected LLM
generator for higher-quality scripts without changing the orchestrator.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from src.video_agent.modules.generate.cat.config import CatScriptConfig, CatScriptSection


class CatScript(BaseModel):
    title: str
    language: str
    duration_seconds: int
    sections: list[CatScriptSection]
    full_text: str
    keywords: list[str] = Field(default_factory=list)


def _join(items: list[str], fallback: str) -> str:
    cleaned = [i.strip() for i in items if i.strip()]
    return "、".join(cleaned) if cleaned else fallback


def build_cat_script(cfg: CatScriptConfig) -> CatScript:
    """Build a compact conversion-oriented talk track from config."""
    if cfg.custom_sections:
        sections = cfg.custom_sections
    elif cfg.language.lower().startswith("zh"):
        product = cfg.product or cfg.topic
        pains = _join(cfg.pain_points, "信息太散、执行成本高、效果不稳定")
        sells = _join(cfg.selling_points, "流程清晰、上手快、结果可复用")
        sections = [
            CatScriptSection(label="hook", text=f"如果你正在做{cfg.topic}，先别急着堆功能。"),
            CatScriptSection(label="pain", text=f"真正拖慢你的，通常是{pains}。"),
            CatScriptSection(label="solution", text=f"{product}的关键，是把步骤拆成能落地的动作。"),
            CatScriptSection(label="proof", text=f"你要优先抓住这几点：{sells}。"),
            CatScriptSection(label="cta", text=cfg.call_to_action),
        ]
    else:
        product = cfg.product or cfg.topic
        pains = _join(cfg.pain_points, "scattered inputs, slow execution, inconsistent output")
        sells = _join(cfg.selling_points, "clear workflow, fast setup, repeatable results")
        sections = [
            CatScriptSection(label="hook", text=f"If you are working on {cfg.topic}, do not start by adding more features."),
            CatScriptSection(label="pain", text=f"The real bottleneck is usually {pains}."),
            CatScriptSection(label="solution", text=f"The practical path for {product} is to turn the idea into executable steps."),
            CatScriptSection(label="proof", text=f"Focus on: {sells}."),
            CatScriptSection(label="cta", text=cfg.call_to_action),
        ]

    full_text = "\n".join(s.text for s in sections)
    return CatScript(
        title=cfg.product or cfg.topic,
        language=cfg.language,
        duration_seconds=cfg.duration_seconds,
        sections=sections,
        full_text=full_text,
        keywords=cfg.keywords,
    )

