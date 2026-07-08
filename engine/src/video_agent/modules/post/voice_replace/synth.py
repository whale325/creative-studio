"""Voice-clone synthesizer adapters.

No model weights are bundled here. The HTTP adapter is meant to call a provider
that the user has verified is licensed for their use case (for example a
self-hosted MIT-licensed OpenVoice V2 service, or a commercial API account).
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

from src.video_agent.modules.post.voice_replace.plan import ReplacementSegment


class DisabledVoiceCloneSynthesizer:
    """Default adapter used until a real provider is configured.

    A production adapter should implement the same two-method surface:
    ``available() -> list[str]`` and ``synthesize(segment, reference_audio,
    output_path, language=None) -> str``.
    """

    def available(self) -> list[str]:
        return ["voice clone synthesizer is not configured"]

    def synthesize(
        self,
        segment: ReplacementSegment,
        reference_audio: str | None,
        output_path: str | Path,
        *,
        language: str | None = None,
    ) -> str:
        raise RuntimeError("voice clone synthesizer is not configured")


class HttpVoiceCloneSynthesizer:
    """Provider adapter over a small JSON HTTP contract.

    Request JSON:
      {
        "text": "local all",
        "reference_audio_base64": "...",
        "reference_audio_name": "reference.wav",
        "language": "en",
        "segment": {"source": "Newsbreak.", "start": 9.92, ...}
      }

    Response can be either raw audio bytes (recommended) or JSON:
      {"audio_base64": "..."}
    """

    def __init__(
        self,
        url: str | None,
        *,
        api_key: str | None = None,
        timeout: int = 120,
    ) -> None:
        self.url = url
        self.api_key = api_key
        self.timeout = timeout

    def available(self) -> list[str]:
        if not self.url:
            return ["provider_url is required for HTTP voice clone provider"]
        return []

    def synthesize(
        self,
        segment: ReplacementSegment,
        reference_audio: str | None,
        output_path: str | Path,
        *,
        language: str | None = None,
    ) -> str:
        if not self.url:
            raise RuntimeError("provider_url is required")
        if reference_audio is None:
            raise RuntimeError("reference_audio is required")

        ref_path = Path(reference_audio)
        payload = {
            "text": segment.target,
            "reference_audio_base64": base64.b64encode(ref_path.read_bytes()).decode("ascii"),
            "reference_audio_name": ref_path.name,
            "language": language,
            "segment": {
                "source": segment.source,
                "target": segment.target,
                "start": segment.start,
                "end": segment.end,
                "word_index": segment.word_index,
            },
        }
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        req = urllib.request.Request(
            self.url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                content_type = resp.headers.get("Content-Type", "")
                body = resp.read()
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"voice clone provider failed: {e.code} {detail}") from e

        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        if "application/json" in content_type:
            data = json.loads(body.decode("utf-8"))
            audio = base64.b64decode(data["audio_base64"])
            output_path.write_bytes(audio)
        else:
            output_path.write_bytes(body)
        return str(output_path)


class LocalSaySynthesizer:
    """macOS local TTS fallback for development word-replacement tests.

    This does not clone the speaker's voice. It only synthesizes the replacement
    text so the word-level splice path can be exercised without an external TTS
    provider.
    """

    def __init__(self, *, voice: str | None = None, rate: int = 180) -> None:
        self.voice = voice or os.environ.get("VIDEO_AGENT_SAY_VOICE")
        self.rate = int(os.environ.get("VIDEO_AGENT_SAY_RATE", str(rate)))
        self.ffmpeg = shutil.which("ffmpeg") or "ffmpeg"

    def available(self) -> list[str]:
        issues: list[str] = []
        if shutil.which("say") is None:
            issues.append("macOS say command is required for local say provider")
        if shutil.which("ffmpeg") is None:
            issues.append("ffmpeg is required for local say provider")
        return issues

    def synthesize(
        self,
        segment: ReplacementSegment,
        reference_audio: str | None,
        output_path: str | Path,
        *,
        language: str | None = None,
    ) -> str:
        del reference_audio, language
        issues = self.available()
        if issues:
            raise RuntimeError("; ".join(issues))

        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="voice_replace_say_") as tmp:
            aiff = Path(tmp) / "speech.aiff"
            cmd = ["say", "-r", str(self.rate), "-o", str(aiff)]
            if self.voice:
                cmd.extend(["-v", self.voice])
            cmd.append(_say_spoken_text(segment.target))
            subprocess.run(cmd, check=True, capture_output=True, text=True)
            subprocess.run(
                [
                    self.ffmpeg,
                    "-y",
                    "-i",
                    str(aiff),
                    "-af",
                    "loudnorm=I=-16:TP=-1.5:LRA=11",
                    "-ac",
                    "1",
                    "-ar",
                    "44100",
                    "-c:a",
                    "pcm_s16le",
                    str(output_path),
                ],
                check=True,
                capture_output=True,
                text=True,
            )
        return str(output_path)


def _say_spoken_text(text: str) -> str:
    """Make very short multi-word replacements intelligible with macOS say."""
    words = [part for part in text.split() if part]
    if 1 < len(words) <= 3:
        return ". ".join(words) + "."
    return text


class ElevenLabsVoiceCloneSynthesizer:
    """ElevenLabs text-to-speech adapter for an already-authorized voice_id."""

    def __init__(
        self,
        voice_id: str | None,
        *,
        api_key: str | None = None,
        model_id: str = "eleven_multilingual_v2",
        output_format: str = "mp3_44100_128",
        stability: float = 0.45,
        similarity_boost: float = 0.85,
        style: float = 0.2,
        use_speaker_boost: bool = True,
        speed: float | None = None,
        timeout: int = 120,
    ) -> None:
        self.voice_id = voice_id
        self.api_key = api_key or os.environ.get("ELEVENLABS_API_KEY")
        self.model_id = model_id
        self.output_format = output_format
        self.stability = stability
        self.similarity_boost = similarity_boost
        self.style = style
        self.use_speaker_boost = use_speaker_boost
        self.speed = speed
        self.timeout = timeout

    def available(self) -> list[str]:
        issues: list[str] = []
        if not self.voice_id:
            issues.append("voice_id is required for ElevenLabs provider")
        if not self.api_key:
            issues.append("ELEVENLABS_API_KEY is required for ElevenLabs provider")
        return issues

    def synthesize(
        self,
        segment: ReplacementSegment,
        reference_audio: str | None,
        output_path: str | Path,
        *,
        language: str | None = None,
    ) -> str:
        del reference_audio, language
        issues = self.available()
        if issues:
            raise RuntimeError("; ".join(issues))

        url = (
            f"https://api.elevenlabs.io/v1/text-to-speech/{self.voice_id}"
            f"?output_format={self.output_format}"
        )
        voice_settings = {
            "stability": self.stability,
            "similarity_boost": self.similarity_boost,
            "style": self.style,
            "use_speaker_boost": self.use_speaker_boost,
        }
        if self.speed is not None:
            voice_settings["speed"] = self.speed
        payload = {
            "text": segment.target,
            "model_id": self.model_id,
            "voice_settings": voice_settings,
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "xi-api-key": self.api_key,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                body = resp.read()
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"ElevenLabs TTS failed: {e.code} {detail}") from e

        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(body)
        return str(output_path)
