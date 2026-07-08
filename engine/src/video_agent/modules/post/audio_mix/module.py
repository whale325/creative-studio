"""Audio SFX/BGM module."""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel

from src.video_agent.core.context.media_context import Artifact, MediaContext
from src.video_agent.core.pipeline.module_base import ModuleBase
from src.video_agent.modules.post.audio_mix.config import AudioMixConfig
from src.video_agent.modules.post.audio_mix.library import resolve_audio_asset
from src.video_agent.modules.post.audio_mix.render import FfmpegAudioMixer, ResolvedBgm, ResolvedCue
from src.video_agent.modules.post.video_input import resolve_video_artifact, validate_video_artifact


class AudioMixModule(ModuleBase):
    name = "audio_mix"
    requires = ["video_input"]
    produces = ["audio_mixed_video"]

    def __init__(self, mixer=None) -> None:
        self._mixer = mixer or FfmpegAudioMixer()

    def validate(self, ctx: MediaContext, cfg: BaseModel | None) -> list[str]:
        if cfg is None:
            return ["AudioMixConfig is required"]
        if not isinstance(cfg, AudioMixConfig):
            return ["cfg must be AudioMixConfig"]
        issues: list[str] = []
        issues.extend(validate_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type))
        try:
            for cue in cfg.sfx:
                path = resolve_audio_asset(cue.name, cue.asset_path, cfg.sfx_library_dirs)
                if not path.exists():
                    issues.append(f"SFX asset not found: {str(path)!r}")
            if cfg.bgm is not None:
                path = resolve_audio_asset(cfg.bgm.name, cfg.bgm.asset_path, cfg.bgm_library_dirs)
                if not path.exists():
                    issues.append(f"BGM asset not found: {str(path)!r}")
        except Exception as exc:
            issues.append(str(exc))
        issues.extend(self._mixer.available())
        return issues

    def run(self, ctx: MediaContext, cfg: BaseModel | None) -> MediaContext:
        if cfg is None:
            raise ValueError("AudioMixConfig is required")
        video = resolve_video_artifact(ctx, input_artifact_type=cfg.input_artifact_type)
        resolved_sfx = [
            ResolvedCue(cue, resolve_audio_asset(cue.name, cue.asset_path, cfg.sfx_library_dirs))
            for cue in cfg.sfx
        ]
        resolved_bgm = (
            ResolvedBgm(
                cfg.bgm,
                resolve_audio_asset(cfg.bgm.name, cfg.bgm.asset_path, cfg.bgm_library_dirs),
            )
            if cfg.bgm is not None
            else None
        )
        out = Path(
            cfg.output_path
            or Path(video.path).with_suffix("").as_posix() + ".audio_mix.mp4"
        )
        final = self._mixer.mix(
            video.path,
            out,
            sfx=resolved_sfx,
            bgm=resolved_bgm,
            original_volume=cfg.original_volume,
        )
        ctx.add_artifact(
            Artifact(
                type="audio_mixed_video",
                path=final,
                produced_by=self.name,
                meta={
                    "sfx_count": len(resolved_sfx),
                    "sfx_assets": [
                        {
                            "path": str(item.path),
                            "name": item.cue.name,
                            "label": item.cue.label,
                            "license": item.cue.license,
                            "at": item.cue.at,
                        }
                        for item in resolved_sfx
                    ],
                    "bgm_asset": (
                        {
                            "path": str(resolved_bgm.path),
                            "name": resolved_bgm.track.name,
                            "label": resolved_bgm.track.label,
                            "license": resolved_bgm.track.license,
                            "duck_against_original": resolved_bgm.track.duck_against_original,
                        }
                        if resolved_bgm is not None
                        else None
                    ),
                    "original_volume": cfg.original_volume,
                },
            )
        )
        return ctx
