"""Resolve the input video artifact for post-production modules."""

from __future__ import annotations

from pathlib import Path

from src.video_agent.core.context.media_context import Artifact, MediaContext


def resolve_video_artifact(
    ctx: MediaContext,
    *,
    input_artifact_type: str | None = None,
) -> Artifact | None:
    artifact = ctx.get_latest_video_artifact(input_artifact_type)
    if artifact is not None:
        return artifact
    if input_artifact_type is None and ctx.source_video:
        return Artifact(type="source_video", path=ctx.source_video, produced_by="source")
    return None


def validate_video_artifact(
    ctx: MediaContext,
    *,
    input_artifact_type: str | None = None,
) -> list[str]:
    artifact = resolve_video_artifact(ctx, input_artifact_type=input_artifact_type)
    label = input_artifact_type or "latest video artifact"
    if artifact is None:
        return [f"{label} missing on context"]
    if not Path(artifact.path).exists():
        return [f"{label} file not found on disk: {artifact.path!r}"]
    return []
