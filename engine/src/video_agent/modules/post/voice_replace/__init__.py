from src.video_agent.modules.post.voice_replace.config import (
    ReplacementRule,
    VoiceReplaceConfig,
)
from src.video_agent.modules.post.voice_replace.module import VoiceReplaceModule
from src.video_agent.modules.post.voice_replace.plan import (
    ReplacementSegment,
    VoiceReplacementPlan,
    build_replacement_plan,
)
from src.video_agent.modules.post.voice_replace.style import (
    VOICE_STYLE_PRESETS,
    VoiceProfile,
    VoiceStyleDecision,
    VoiceStylePreset,
    VoiceStyleSelectorConfig,
    choose_voice_style,
    estimate_words_per_minute,
)

__all__ = [
    "ReplacementRule",
    "ReplacementSegment",
    "VOICE_STYLE_PRESETS",
    "VoiceProfile",
    "VoiceReplaceConfig",
    "VoiceReplaceModule",
    "VoiceStyleDecision",
    "VoiceStylePreset",
    "VoiceStyleSelectorConfig",
    "VoiceReplacementPlan",
    "build_replacement_plan",
    "choose_voice_style",
    "estimate_words_per_minute",
]
