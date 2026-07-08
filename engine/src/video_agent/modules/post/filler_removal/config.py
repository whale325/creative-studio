"""Filler-removal config — transcript-driven "remove filler words" (Descript 风格).

转写驱动、纯本地、零成本：识别口头禅/语气词的词级时间戳,从视频里剪掉对应区间,
保留区间补集后重新拼接。``fillers`` 是命中词表(英文 + 中文常见语气词的合理默认),
``padding_ms`` 在删除区间前后各留一点白,避免切到邻词的字头/字尾。
"""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator

# 默认口头禅词表:英文常见 filler + 中文常见语气/填充词。
# 多词短语(如 "you know")按连续 token 滑窗匹配;单词/单 token 直接匹配。
DEFAULT_FILLERS = [
    # English
    "um", "uh", "erm", "uhm", "hmm", "mm", "ah", "er",
    "like", "you know", "i mean", "sort of", "kind of",
    "basically", "actually", "literally", "honestly", "right",
    # 中文
    "嗯", "呃", "啊", "哦", "那个", "就是", "然后那个", "这个",
    "就是说", "怎么说呢", "对吧",
]


class FillerRemovalConfig(BaseModel):
    fillers: list[str] = Field(default_factory=lambda: list(DEFAULT_FILLERS))  # 命中即删
    padding_ms: int = 50            # 删除区间前后各留白(毫秒),避免切到邻词
    language: str | None = None     # 传给转写器
    whisper_model: str = "base"     # 本地 faster-whisper 模型尺寸
    input_artifact_type: str | None = None  # 指定基于哪个视频 artifact;None=source_video
    output_path: str | None = None
    crf: int = 18

    @field_validator("padding_ms")
    @classmethod
    def _non_negative_padding(cls, v: int) -> int:
        if v < 0:
            raise ValueError("padding_ms must be non-negative")
        return v
