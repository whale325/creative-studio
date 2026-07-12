// lib/studio/edit-task.ts — 后期剪辑任务：复用历史视频做源 → video_agent 剪辑 → 落统一库。
//
// 设计要点（对齐需求）：
//  1. 统一 DB：剪辑产物写进同一个 kv_studio_gen_tasks（mode='edit'），和原始生成同库。
//  2. 命名区分：剪辑产物 name = 源名 + 英文后缀 `_edit`（多次剪辑递增 _edit2/_edit3…），
//     与原始视频清楚区分，但保持"同名"血缘。
//  3. source_task_id 指回历史库里那条原始视频，可溯源。
import { ObjectId } from 'mongodb';
import { genTasksColl } from '@/lib/studio/gen-mongo';
import type { GenTaskDoc, GenStatus, EditStep } from '@/lib/studio/gen-types';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.VIDEO_AGENT_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');
function sourceForEngine(source: string): string {
  if (source.startsWith('/uploads/')) {
    return path.join(process.cwd(), 'public', decodeURIComponent(source.slice(1)));
  }
  return source;
}

function valueForEngine(value: unknown): unknown {
  if (typeof value === 'string') return sourceForEngine(value);
  if (Array.isArray(value)) return value.map(valueForEngine);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, valueForEngine(v)]));
  }
  return value;
}

function stepsForEngine(steps: EditStep[]): EditStep[] {
  return valueForEngine(steps) as EditStep[];
}

async function publicUrlForLocalOutput(jobId: string, outputUrl?: string, localOutputPath?: string): Promise<string | undefined> {
  let src = localOutputPath || '';
  if (!src && outputUrl?.startsWith('file://')) {
    try { src = fileURLToPath(outputUrl); } catch { src = ''; }
  }
  if (!src) return outputUrl;
  const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
  await mkdir(uploadsDir, { recursive: true });
  const name = `video_agent_${jobId}.mp4`;
  await copyFile(src, path.join(uploadsDir, name));
  return `/uploads/${encodeURIComponent(name)}`;
}

function mapStatus(s: string): GenStatus {
  if (s === 'completed' || s === 'succeeded' || s === 'success') return 'completed';
  if (s === 'failed') return 'failed';
  if (s === 'cancelled') return 'cancelled';
  if (s === 'queued') return 'queued';
  return 'running';
}

/** 从源任务取一个可读基名（去扩展名），用于派生剪辑产物名。 */
function baseNameOf(src: Partial<GenTaskDoc> | null): string {
  if (src?.name) return src.name.replace(/\.[a-z0-9]+$/i, '').replace(/_edit\d*$/i, '');
  const p = (src?.prompt || '').trim();
  if (p) return p.slice(0, 24).replace(/[\s/\\:*?"<>|]+/g, '_').replace(/_+$/g, '') || 'video';
  return 'video';
}

/** 剪辑产物英文后缀名：<base>_edit，已存在则 _edit2 / _edit3 …（同源去重）。 */
async function deriveEditName(username: string, sourceTaskId: string | undefined, base: string): Promise<string> {
  let existing = 0;
  try {
    const coll = await genTasksColl();
    const query: any = { username, mode: 'edit' };
    if (sourceTaskId) query.source_task_id = sourceTaskId;
    existing = await coll.countDocuments(query).catch(() => 0);
  } catch {
    existing = 0;
  }
  const suffix = existing === 0 ? '_edit' : `_edit${existing + 1}`;
  return `${base}${suffix}`;
}

export interface CreateEditInput {
  source_video_url: string;
  source_task_id?: string;
  steps: EditStep[];
  operation?: Record<string, unknown>;
}

export interface EditTaskResult {
  ok: boolean;
  status: number;
  task?: any;
  job_id?: string;
  error?: string;
}

function normalizeEditOperation(input: CreateEditInput, source: Partial<GenTaskDoc> | null, name: string): Record<string, unknown> {
  const raw = input.operation && typeof input.operation === 'object' ? input.operation : {};
  const actions = Array.isArray((raw as any).actions) && (raw as any).actions.length
    ? (raw as any).actions.map((x: unknown) => String(x)).filter(Boolean)
    : input.steps.map((s: any) => String(s?.module || s?.op || s?.type || '')).filter(Boolean);
  return {
    confirmed_at: typeof (raw as any).confirmed_at === 'string' ? (raw as any).confirmed_at : new Date().toISOString(),
    source: {
      task_id: input.source_task_id,
      url: input.source_video_url,
      name: source?.name || source?.prompt || (raw as any).source?.name || name,
      ...(raw as any).source && typeof (raw as any).source === 'object' ? (raw as any).source : {},
    },
    actions,
    confirmed_params: {
      steps: input.steps,
      ...(raw as any).confirmed_params && typeof (raw as any).confirmed_params === 'object' ? (raw as any).confirmed_params : {},
    },
    reference_image_style: (raw as any).reference_image_style,
    reference_style: (raw as any).reference_style,
    timeline: (raw as any).timeline && typeof (raw as any).timeline === 'object' ? (raw as any).timeline : undefined,
    notes: typeof (raw as any).notes === 'string' ? (raw as any).notes : undefined,
  };
}

/** 提交剪辑 job 到 video_agent，并把任务落入统一库（mode='edit' + 派生名）。 */
export async function createEditTask(username: string, input: CreateEditInput): Promise<EditTaskResult> {
  let coll: Awaited<ReturnType<typeof genTasksColl>> | null = null;
  try { coll = await genTasksColl(); } catch { coll = null; }

  // 取源任务（用于命名 + prompt 血缘）。source_task_id 可能是前端临时 id，查不到不致命。
  let src: GenTaskDoc | null = null;
  if (coll && input.source_task_id) {
    try { src = await coll.findOne({ _id: new ObjectId(input.source_task_id) } as any); } catch { /* 非法 id */ }
  }
  const base = baseNameOf(src);
  const name = await deriveEditName(username, input.source_task_id, base);
  const editOperation = normalizeEditOperation(input, src, name);

  // 调剪辑引擎
  let jobId: string | undefined;
  let status: GenStatus = 'queued';
  let progress = 0;
  let error: string | undefined;
  try {
    const r = await fetch(`${BASE}/video_agent/jobs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_video_url: sourceForEngine(input.source_video_url), steps: stepsForEngine(input.steps), project_id: `studio_${username}` }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, error: j?.error || j?.detail || `剪辑引擎 HTTP ${r.status}` };
    jobId = j.job_id || j.id;
    status = mapStatus(j.status || 'queued');
    progress = typeof j.progress === 'number' ? j.progress : 0;
  } catch (e: any) {
    return { ok: false, status: 502, error: `剪辑引擎不可达：${e?.message || e}` };
  }

  const now = new Date();
  const doc: GenTaskDoc = {
    kind: 'video', mode: 'edit', model: 'video_agent',
    prompt: src?.prompt || `后期剪辑：${name}`,
    params: {}, references: [],
    name, source_task_id: input.source_task_id, edit_steps: input.steps,
    edit_operation: editOperation,
    upstream_task_id: jobId, status, progress, outputs: [],
    username, created_at: now, updated_at: now, completed_at: null,
  } as GenTaskDoc;
  if (!coll) {
    return { ok: true, status: 200, job_id: jobId, task: { ...doc, _id: `local_${jobId}` } };
  }
  const ins = await coll.insertOne(doc as any);
  return { ok: true, status: 200, job_id: jobId, task: { ...doc, _id: String((ins as any).insertedId) } };
}

/** 轮询剪辑 job 状态，完成时把成片 url 回写到统一库的那条任务。
 *  owner 隔离(F2 IDOR):非 admin 必须夹 owner，否则任意登录用户凭 jobId 读/改他人剪辑成片。
 *  username 用 session.username（login 已 toLowerCase，存值一致，不会匹配不到）。 */
export async function syncEditJob(username: string, jobId: string, isAdmin = false): Promise<{ status: number; body: any }> {
  let up: any = {};
  try {
    const r = await fetch(`${BASE}/video_agent/jobs/${encodeURIComponent(jobId)}`, { cache: 'no-store' });
    up = await r.json().catch(() => ({}));
    if (!r.ok) return { status: r.status, body: up };
  } catch (e: any) {
    return { status: 502, body: { error: `剪辑引擎不可达：${e?.message || e}` } };
  }

  const status = mapStatus(up.status || 'running');
  const progress = typeof up.progress === 'number' ? up.progress : 0;
  let outputUrl: string | undefined = up.output_url || undefined;
  if (status === 'completed') {
    try {
      outputUrl = await publicUrlForLocalOutput(jobId, outputUrl, up.local_output_path || undefined);
    } catch {
      // Keep the engine URL if the local copy fails; status/error still surface below.
    }
  }

  let coll: Awaited<ReturnType<typeof genTasksColl>> | null = null;
  try { coll = await genTasksColl(); } catch { coll = null; }
  if (!coll) {
    return { status: 200, body: { status: up.status, progress, output_url: outputUrl, local_output_path: up.local_output_path, error: up.error, task: null } };
  }
  // job_id(upstream_task_id)+ owner 夹:非 admin 只能回写自己(或被分享给自己)的剪辑任务。
  // 不夹 owner 时,任意登录用户凭别人的 jobId 即可读改他人成片(F2 IDOR)。
  const filter: any = { upstream_task_id: jobId };
  if (!isAdmin) filter.$or = [{ username }, { shared_with: username }];
  const set: any = { status, progress, updated_at: new Date() };
  if (up.error) set.error = String(up.error).slice(0, 600);
  if (status === 'completed' && outputUrl) {
    set.outputs = [outputUrl];
    set.upstream_url = outputUrl;
    set.completed_at = new Date();
    set.progress = 100;
  }
  let task: any = null;
  try {
    const r = await coll.findOneAndUpdate(filter, { $set: set } as any, { returnDocument: 'after' } as any);
    task = (r as any)?.value || null;
    if (task) task = { ...task, _id: String(task._id) };
  } catch { /* 回写失败不阻塞前端轮询 */ }

  return { status: 200, body: { status: up.status, progress, output_url: outputUrl, error: up.error, task } };
}
