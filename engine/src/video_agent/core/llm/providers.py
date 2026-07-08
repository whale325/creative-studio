"""Small OpenAI-compatible chat client.

The project deliberately keeps provider integration thin: callers pass messages
and receive text, while validation remains in the domain layer.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Protocol


class ChatProvider(Protocol):
    def complete(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float = 0.1,
        max_tokens: int = 1200,
    ) -> str:
        """Return the assistant text for a chat completion."""


@dataclass
class OpenAICompatibleChatProvider:
    """Provider for CloudSky/OpenAI-compatible ``/v1/chat/completions`` APIs."""

    base_url: str
    api_key: str
    models: list[str]
    timeout_s: float = 60.0

    @classmethod
    def from_env(cls) -> "OpenAICompatibleChatProvider | None":
        provider = os.environ.get("VIDEO_AGENT_PLANNER_PROVIDER", "").strip().lower()
        if provider not in {"icloudsky", "cloudsky", "openai-compatible"}:
            return None
        api_key = (
            os.environ.get("ICLOUDSKY_API_KEY")
            or os.environ.get("CLOUDSKY_API_KEY")
            or os.environ.get("OPENAI_API_KEY")
        )
        if not api_key:
            return None
        base_url = os.environ.get("ICLOUDSKY_BASE_URL", "https://vertex-api.icloudsky.com")
        models = _models_from_env()
        return cls(base_url=base_url, api_key=api_key, models=models)

    def complete(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float = 0.1,
        max_tokens: int = 1200,
    ) -> str:
        errors: list[str] = []
        for model in self.models:
            try:
                return self._complete_with_model(
                    model,
                    messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                )
            except Exception as exc:
                errors.append(f"{model}: {exc}")
        raise RuntimeError("all planner models failed: " + "; ".join(errors))

    def _complete_with_model(
        self,
        model: str,
        messages: list[dict[str, str]],
        *,
        temperature: float,
        max_tokens: int,
    ) -> str:
        body = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        request = urllib.request.Request(
            f"{self.base_url.rstrip('/')}/v1/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_s) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            message = _extract_error(raw) or raw[:400] or f"HTTP {exc.code}"
            raise RuntimeError(f"chat completion failed: {message}") from exc

        content = payload.get("choices", [{}])[0].get("message", {}).get("content")
        if not isinstance(content, str) or not content.strip():
            raise RuntimeError("chat completion returned empty content")
        return content


def _models_from_env() -> list[str]:
    raw = os.environ.get("VIDEO_AGENT_PLANNER_MODELS")
    if raw:
        models = [item.strip() for item in raw.split(",") if item.strip()]
        if models:
            return models
    single = os.environ.get("VIDEO_AGENT_PLANNER_MODEL")
    if single and single.strip():
        return [single.strip()]
    return ["claude-sonnet-4-6", "gpt-5.5", "deepseek-v4-flash"]


def _extract_error(raw: str) -> str | None:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return None
    error = payload.get("error")
    if isinstance(error, dict) and isinstance(error.get("message"), str):
        return error["message"]
    if isinstance(payload.get("message"), str):
        return payload["message"]
    return None
