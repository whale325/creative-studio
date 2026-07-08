"""Standalone video_agent post-production engine (slim, no algo-repo deps).

复刻 src/api/routes/video_agent.py 的 /video_agent/* 接口,但把 S3 上传从
src.l2s.s3_utils(会级联整个算法仓 src.config/video_base)换成直接 boto3,
这样只依赖自包含的 src/video_agent + boto3,可独立部署在 create.vibix EC2。

依赖运行时:ffmpeg/ffprobe(post 子进程)· node + remotion-composer(字幕/转场渲染)
· FAL_KEY + VIDEO_AGENT_TRANSCRIBER=fal(轻量转写)· AWS_*(成片回传 S3)。

2026-06-30 对齐算法仓:新增 /plan(direct-module LLM planner) + SSRF 守卫 +
补全 _PANEL_MODULES(color/stabilize/denoise/volume/filler_removal/silence_removal/shot_replace)。
"""
from __future__ import annotations

import ipaddress
import logging
import os
import shutil
import socket
import tempfile
import urllib.request
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

import boto3
from fastapi import APIRouter, BackgroundTasks, FastAPI, HTTPException
from pydantic import BaseModel

from src.video_agent.apps.run_pipeline import CONFIGS, build_registry
from src.video_agent.core.context.media_context import MediaContext
from src.video_agent.core.llm.module_planner import plan_module_steps
from src.video_agent.core.llm.providers import OpenAICompatibleChatProvider
from src.video_agent.core.pipeline.orchestrator import Pipeline
from src.video_agent.modules.post.audio_preserve import repair_quiet_audio

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("video_agent")

AWS_S3_BUCKET = os.environ.get("AWS_S3_BUCKET", "")
S3_PUBLIC_BASE = os.environ.get("S3_PUBLIC_BASE", "").rstrip("/")
AWS_REGION = os.environ.get("AWS_DEFAULT_REGION", "us-east-2")
ALLOW_LOCAL_FILES = os.environ.get("VIDEO_AGENT_ALLOW_LOCAL_FILES", "0") == "1"
ALLOW_LOCALHOST_SOURCE = os.environ.get("VIDEO_AGENT_ALLOW_LOCALHOST_SOURCE", "0") == "1"
LOCAL_OUTPUT_DIR = os.environ.get("VIDEO_AGENT_LOCAL_OUTPUT_DIR", "").strip()
if not LOCAL_OUTPUT_DIR and not AWS_S3_BUCKET:
    LOCAL_OUTPUT_DIR = str(Path.home() / "Desktop" / "video")

_s3 = None
def s3_client():
    global _s3
    if _s3 is None:
        _s3 = boto3.client("s3", region_name=AWS_REGION)
    return _s3

def s3_url(key: str) -> str:
    if S3_PUBLIC_BASE:
        return f"{S3_PUBLIC_BASE}/{key}"
    return f"https://{AWS_S3_BUCKET}.s3.{AWS_REGION}.amazonaws.com/{key}"

router = APIRouter(prefix="/video_agent", tags=["video_agent"])
_JOBS: dict[str, dict[str, Any]] = {}
_PANEL_MODULES = {
    "trim", "subtitle", "effects", "transitions", "audio_mix",
    "broll_overlay", "pip_overlay", "pov_generate", "pov_overlay", "ui_overlay", "sticker_overlay", "cta_overlay", "cat_overlay", "voice_replace", "hook",
    "color", "stabilize", "denoise", "volume",
    "filler_removal", "silence_removal", "shot_replace",
}


@router.get("/modules")
def list_modules() -> dict[str, Any]:
    mods = []
    for name in sorted(CONFIGS):
        if name not in _PANEL_MODULES:
            continue
        mods.append({"name": name, "schema": CONFIGS[name].model_json_schema()})
    return {"modules": mods}


class JobRequest(BaseModel):
    source_video_url: str
    steps: list[dict[str, Any]]
    project_id: str | None = None


def _build_steps(items: list[dict[str, Any]]):
    steps = []
    for item in items:
        name = item.get("module")
        cfg_cls = CONFIGS.get(name) if name else None
        if cfg_cls is None or name not in _PANEL_MODULES:
            raise ValueError(f"unsupported module {name!r}")
        steps.append((name, cfg_cls.model_validate(item.get("config") or {})))
    return steps


def _validate_source_url(url: str) -> None:
    """SSRF/LFI guard: only public http(s); block file:// and private/metadata IPs."""
    parsed = urlparse((url or "").strip())
    if ALLOW_LOCAL_FILES and (parsed.scheme == "file" or (not parsed.scheme and Path(url).is_absolute())):
        p = Path(unquote(parsed.path if parsed.scheme == "file" else url)).expanduser()
        if not p.exists() or not p.is_file():
            raise HTTPException(status_code=400, detail=f"local source file not found: {p}")
        return
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail=f"source_video_url must be http(s); blocked scheme {parsed.scheme!r}")
    host = parsed.hostname
    if not host:
        raise HTTPException(status_code=400, detail="source_video_url has no host")
    allow_loopback = ALLOW_LOCALHOST_SOURCE and host.lower() in {"localhost", "127.0.0.1", "::1"}
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        raise HTTPException(status_code=400, detail=f"source_video_url host not resolvable: {host}")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if allow_loopback and ip.is_loopback:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise HTTPException(status_code=400, detail=f"source_video_url resolves to a blocked address ({ip})")


@router.post("/jobs")
def create_job(req: JobRequest, bg: BackgroundTasks) -> dict[str, Any]:
    if not req.steps:
        raise HTTPException(status_code=400, detail="steps must be non-empty")
    _validate_source_url(req.source_video_url)  # SSRF/LFI guard before any fetch
    try:
        _build_steps(req.steps)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from None
    job_id = uuid.uuid4().hex
    _JOBS[job_id] = {"status": "queued", "progress": 0, "output_url": None, "error": None}
    bg.add_task(_run_job, job_id, req)
    return {"job_id": job_id, "status": "queued"}


@router.get("/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    job = _JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    return {"job_id": job_id, **job}


class PlanRequest(BaseModel):
    text: str


class _UnavailablePlannerProvider:
    def complete(self, *args: Any, **kwargs: Any) -> str:
        raise RuntimeError(
            "edit planner not configured: set VIDEO_AGENT_PLANNER_PROVIDER (icloudsky) and an API key."
        )


@router.post("/plan")
def plan_edit(req: PlanRequest) -> dict[str, Any]:
    """Natural-language → validated edit steps (server-side direct-module planner).

    studio 聊天 agent / bot 把剪辑请求作为 text 发来,回 reply + steps:[{module,config}]
    可直接 POST /jobs。需配 VIDEO_AGENT_PLANNER_PROVIDER(+ICLOUDSKY key);未配回 ok=false。
    """
    text = (req.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text must be non-empty")

    provider = OpenAICompatibleChatProvider.from_env() or _UnavailablePlannerProvider()

    try:
        planned = plan_module_steps(text, provider, CONFIGS, _PANEL_MODULES)
    except Exception as e:  # noqa: BLE001
        logger.exception("video_agent plan failed")
        return {"ok": False, "reply": "", "steps": [], "errors": [f"planner failed: {str(e)[:300]}"]}

    steps: list[dict[str, Any]] = []
    errors: list[str] = []
    for item in planned["steps"]:
        name = item["module"]
        cfg_cls = CONFIGS.get(name)
        if cfg_cls is None or name not in _PANEL_MODULES:
            errors.append(f"unsupported module {name!r}")
            continue
        try:
            cfg = cfg_cls.model_validate(item.get("config") or {})
        except Exception as e:  # noqa: BLE001
            errors.append(f"{name}: {str(e)[:200]}")
            continue
        steps.append({"module": name, "config": cfg.model_dump(exclude_none=True)})

    return {"ok": bool(steps) and not errors, "reply": planned.get("reply", ""), "steps": steps, "errors": errors}


def _run_job(job_id: str, req: JobRequest) -> None:
    job = _JOBS[job_id]
    job["status"] = "running"
    tmp = Path(tempfile.mkdtemp(prefix=f"va_{job_id}_"))
    try:
        src = tmp / "source.mp4"
        parsed = urlparse(req.source_video_url)
        if ALLOW_LOCAL_FILES and (parsed.scheme == "file" or (not parsed.scheme and Path(req.source_video_url).is_absolute())):
            local_src = Path(unquote(parsed.path if parsed.scheme == "file" else req.source_video_url)).expanduser()
            shutil.copyfile(local_src, src)
        else:
            urllib.request.urlretrieve(req.source_video_url, src)  # noqa: S310
        ctx = MediaContext(project_id=req.project_id or job_id, source_video=str(src))
        out = Pipeline(build_registry(), tmp).run(ctx, _build_steps(req.steps))
        latest = out.get_latest_video_artifact()
        if latest is None or not Path(latest.path).exists():
            raise RuntimeError("pipeline produced no video artifact")
        try:
            if repair_quiet_audio(latest.path, src):
                logger.info("video_agent job %s repaired quiet audio", job_id)
        except Exception:
            logger.exception("video_agent job %s audio repair failed; keeping rendered audio", job_id)
        local_output_path = None
        if LOCAL_OUTPUT_DIR:
            output_dir = Path(LOCAL_OUTPUT_DIR).expanduser()
            output_dir.mkdir(parents=True, exist_ok=True)
            local_output_path = output_dir / f"{job_id}.mp4"
            shutil.copyfile(latest.path, local_output_path)
        key = f"video-agent/output/{job_id}.mp4"
        if AWS_S3_BUCKET:
            s3_client().upload_file(str(latest.path), AWS_S3_BUCKET, key, ExtraArgs={"ContentType": "video/mp4"})
            output_url = s3_url(key)
        elif local_output_path:
            output_url = local_output_path.as_uri()
        else:
            output_url = None
        job.update(
            status="completed",
            progress=100,
            output_url=output_url,
            local_output_path=str(local_output_path) if local_output_path else None,
        )
    except Exception as e:  # noqa: BLE001
        logger.exception("video_agent job %s failed", job_id)
        job.update(status="failed", error=str(e)[:600])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


app = FastAPI(title="video_agent post-production engine (standalone)")
app.include_router(router)


@app.get("/health")
def health() -> dict:
    return {"ok": True, "service": "video_agent", "bucket": AWS_S3_BUCKET}
