"""fal.ai Demucs stem separation — no local demucs / torch needed.

Same ``StemPaths(vocals, background)`` contract as ``DemucsStemSeparator`` so
voice_replace stems mode (replace voice, keep original BGM) works without bundling
demucs + model weights. Flow: extract audio (ffmpeg) → upload to fal → fal-ai/demucs
→ download ``vocals`` + (``drums``+``bass``+``other`` ffmpeg-mixed into one
``no_vocals`` background) stem.
"""

from __future__ import annotations

import os
import subprocess
import urllib.request
from pathlib import Path

from src.video_agent.core.transcript.audio import extract_audio
from src.video_agent.modules.post.voice_replace.separation import StemPaths

FAL_DEMUCS_MODEL = "fal-ai/demucs"


class FalStemSeparator:
    """fal.ai demucs separator. Drop-in for DemucsStemSeparator."""

    def __init__(self, model: str = "htdemucs") -> None:
        self.model = model

    def available(self) -> list[str]:
        if not os.environ.get("FAL_KEY"):
            return ["FAL_KEY not set — fal stem separator requires it"]
        return []

    def separate(
        self,
        media_path: str | Path,
        output_dir: str | Path,
        *,
        model: str | None = None,
    ) -> StemPaths:
        if not os.environ.get("FAL_KEY"):
            raise RuntimeError("FAL_KEY not set — fal stem separator requires it")
        import fal_client

        output_dir = Path(output_dir)
        output_dir.mkdir(parents=True, exist_ok=True)
        wav = extract_audio(media_path, output_dir / "_source.wav")
        audio_url = fal_client.upload_file(str(wav))
        result = fal_client.subscribe(
            FAL_DEMUCS_MODEL,
            arguments={
                "audio_url": audio_url,
                "model": model or self.model,
                "stems": ["vocals", "drums", "bass", "other"],
                "output_format": "wav",
            },
        ) or {}

        def _download(stem: str, dest: Path) -> Path | None:
            obj = result.get(stem)
            url = obj.get("url") if isinstance(obj, dict) else None
            if not url:
                return None
            urllib.request.urlretrieve(url, dest)  # noqa: S310 (trusted fal URL)
            return dest

        vocals = _download("vocals", output_dir / "vocals.wav")
        if vocals is None:
            raise RuntimeError("fal demucs returned no vocals stem")

        # background (no_vocals) = drums + bass + other, mixed into one track.
        bg_parts = [
            p for p in (
                _download("drums", output_dir / "drums.wav"),
                _download("bass", output_dir / "bass.wav"),
                _download("other", output_dir / "other.wav"),
            ) if p is not None
        ]
        background = output_dir / "no_vocals.wav"
        if len(bg_parts) >= 2:
            cmd = ["ffmpeg", "-y"]
            for p in bg_parts:
                cmd += ["-i", str(p)]
            cmd += [
                "-filter_complex", f"amix=inputs={len(bg_parts)}:normalize=0",
                "-c:a", "pcm_s16le", str(background),
            ]
            subprocess.run(cmd, capture_output=True, text=True, check=True)
        elif len(bg_parts) == 1:
            bg_parts[0].replace(background)
        else:
            raise RuntimeError("fal demucs returned no background stems")

        return StemPaths(str(vocals), str(background))
