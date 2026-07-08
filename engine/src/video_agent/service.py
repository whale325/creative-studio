"""Standalone ASGI app exposing ONLY the video_agent post-production API.

Lets the post-production engine run LIGHT — without langgraph / ML / the full
oxygeon-engine app. studio (agentic_asset) points VIDEO_AGENT_BASE_URL at this.

Run:
    cd apps/newsbreak-ad-engine
    .venv/bin/python -m uvicorn src.video_agent.service:app --host 0.0.0.0 --port 8000

Runtime needs:
    - ffmpeg / ffprobe                     (post-production subprocess)
    - src/video_agent/remotion-composer    (npm install — subtitle/transition render)
    - FAL_KEY + VIDEO_AGENT_TRANSCRIBER=fal (light transcription, no local whisper)
    - AWS_* / S3_*                         (output upload, surfaced back to studio)
    - pip install fastapi uvicorn boto3 pydantic fal-client
"""

from __future__ import annotations

from fastapi import FastAPI

from src.api.routes.video_agent import router

app = FastAPI(title="video_agent post-production engine")
app.include_router(router)


@app.get("/health")
def health() -> dict:
    return {"ok": True, "service": "video_agent"}
