"""CLI: run a generic module pipeline from JSON.

Example config:

{
  "project_id": "demo",
  "source_video": "/path/input.mp4",
  "steps": [
    {"module": "subtitle", "config": {"style": "word_by_word"}},
    {"module": "broll_overlay", "config": {"brolls": []}},
    {"module": "audio_mix", "config": {"bgm": {"asset_path": "/path/bgm.mp3"}}}
  ]
}
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from src.video_agent.config.env import load_dotenv
from src.video_agent.core.context.media_context import MediaContext, Transcript
from src.video_agent.core.pipeline.orchestrator import PROJECT_FILE, Pipeline
from src.video_agent.core.pipeline.registry import ModuleRegistry
from src.video_agent.modules.generate.cat import CatScriptConfig, CatScriptModule
from src.video_agent.modules.generate.hook.module import HookConfig, HookModule
from src.video_agent.modules.generate.pov import PovGenerateConfig, PovGenerateModule
from src.video_agent.modules.post.audio_mix import AudioMixConfig, AudioMixModule
from src.video_agent.modules.post.broll_overlay import BrollOverlayConfig, BrollOverlayModule
from src.video_agent.modules.post.cat_overlay import CatOverlayConfig, CatOverlayModule, CtaOverlayModule
from src.video_agent.modules.post.color import ColorConfig, ColorModule
from src.video_agent.modules.post.denoise import DenoiseConfig, DenoiseModule
from src.video_agent.modules.post.effects import EffectsConfig, EffectsModule
from src.video_agent.modules.post.filler_removal import FillerRemovalConfig, FillerRemovalModule
from src.video_agent.modules.post.pip_overlay import PipOverlayConfig, PipOverlayModule
from src.video_agent.modules.post.pov_overlay import PovOverlayConfig, PovOverlayModule
from src.video_agent.modules.post.shot_replace import ShotReplaceConfig, ShotReplaceModule
from src.video_agent.modules.post.silence_removal import SilenceRemovalConfig, SilenceRemovalModule
from src.video_agent.modules.post.stabilize import StabilizeConfig, StabilizeModule
from src.video_agent.modules.post.sticker_overlay import StickerOverlayConfig, StickerOverlayModule
from src.video_agent.modules.post.subtitle import SubtitleConfig, SubtitleModule
from src.video_agent.modules.post.transitions import TransitionConfig, TransitionModule
from src.video_agent.modules.post.trim import TrimConfig, TrimModule
from src.video_agent.modules.post.ui_overlay import UiOverlayConfig, UiOverlayModule
from src.video_agent.modules.post.voice_replace import VoiceReplaceConfig, VoiceReplaceModule
from src.video_agent.modules.post.volume import VolumeConfig, VolumeModule


CONFIGS = {
    "audio_mix": AudioMixConfig,
    "broll_overlay": BrollOverlayConfig,
    "cat_overlay": CatOverlayConfig,
    "cta_overlay": CatOverlayConfig,
    "cat_script": CatScriptConfig,
    "hook": HookConfig,
    "pov_generate": PovGenerateConfig,
    "effects": EffectsConfig,
    "pip_overlay": PipOverlayConfig,
    "pov_overlay": PovOverlayConfig,
    "subtitle": SubtitleConfig,
    "transitions": TransitionConfig,
    "trim": TrimConfig,
    "ui_overlay": UiOverlayConfig,
    "voice_replace": VoiceReplaceConfig,
    "color": ColorConfig,
    "stabilize": StabilizeConfig,
    "denoise": DenoiseConfig,
    "volume": VolumeConfig,
    "filler_removal": FillerRemovalConfig,
    "silence_removal": SilenceRemovalConfig,
    "shot_replace": ShotReplaceConfig,
    "sticker_overlay": StickerOverlayConfig,
}


def build_registry() -> ModuleRegistry:
    reg = ModuleRegistry()
    for module in (
        AudioMixModule(),
        BrollOverlayModule(),
        CtaOverlayModule(),
        CatOverlayModule(),
        CatScriptModule(),
        HookModule(),
        PovGenerateModule(),
        EffectsModule(),
        PipOverlayModule(),
        PovOverlayModule(),
        SubtitleModule(),
        TransitionModule(),
        TrimModule(),
        UiOverlayModule(),
        VoiceReplaceModule(),
        ColorModule(),
        StabilizeModule(),
        DenoiseModule(),
        VolumeModule(),
        FillerRemovalModule(),
        SilenceRemovalModule(),
        ShotReplaceModule(),
        StickerOverlayModule(),
    ):
        reg.register(module)
    return reg


def _load_context(project_dir: Path, data: dict[str, Any]) -> MediaContext:
    existing = project_dir / PROJECT_FILE
    if data.get("resume") and existing.exists():
        return MediaContext.model_validate_json(existing.read_text(encoding="utf-8"))

    transcript = None
    if data.get("transcript_path"):
        tx_data = json.loads(Path(data["transcript_path"]).read_text(encoding="utf-8"))
        transcript = Transcript.model_validate(tx_data.get("transcript", tx_data))
    elif data.get("transcript"):
        transcript = Transcript.model_validate(data["transcript"])

    return MediaContext(
        project_id=data.get("project_id") or project_dir.name,
        source_video=data.get("source_video"),
        transcript=transcript,
        metadata=data.get("metadata", {}),
    )


def _build_steps(items: list[dict[str, Any]]):
    steps = []
    for item in items:
        name = item["module"]
        cfg_cls = CONFIGS.get(name)
        if cfg_cls is None:
            raise ValueError(f"unsupported module {name!r}")
        cfg_data = item.get("config") or {}
        steps.append((name, cfg_cls.model_validate(cfg_data)))
    return steps


def main(argv: list[str] | None = None) -> int:
    load_dotenv()
    parser = argparse.ArgumentParser(description="Run a generic video-agent pipeline.")
    parser.add_argument("--project-dir", required=True)
    parser.add_argument("--config", required=True)
    args = parser.parse_args(argv)

    project_dir = Path(args.project_dir)
    data = json.loads(Path(args.config).read_text(encoding="utf-8"))
    ctx = _load_context(project_dir, data)
    out = Pipeline(build_registry(), project_dir).run(ctx, _build_steps(data.get("steps", [])))
    latest = out.get_latest_video_artifact()
    if latest:
        print(f"\nlatest_video: {latest.path}")
        print(f"   artifact_type={latest.type} produced_by={latest.produced_by}")
    print(f"project_json: {project_dir / PROJECT_FILE}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
