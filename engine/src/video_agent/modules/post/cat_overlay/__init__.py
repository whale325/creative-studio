from src.video_agent.modules.post.cat_overlay.config import CatOverlayConfig, CatTailReplace, CatTrigger
from src.video_agent.modules.post.cat_overlay.module import CatOverlayModule, CtaOverlayModule
from src.video_agent.modules.post.cat_overlay.timeline import CatOverlayEvent, compile_cat_timeline

CtaOverlayConfig = CatOverlayConfig
CtaOverlayEvent = CatOverlayEvent
CtaTailReplace = CatTailReplace
CtaTrigger = CatTrigger

__all__ = [
    "CatOverlayConfig",
    "CatOverlayEvent",
    "CatOverlayModule",
    "CatTailReplace",
    "CatTrigger",
    "CtaOverlayConfig",
    "CtaOverlayEvent",
    "CtaOverlayModule",
    "CtaTailReplace",
    "CtaTrigger",
    "compile_cat_timeline",
]
