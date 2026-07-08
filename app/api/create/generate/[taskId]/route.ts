// GET    /api/generate/[taskId] — 拉上游状态推进；completed 时下载火山 TOS 链转存 NB
// DELETE /api/generate/[taskId] — 本地标记取消

import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { getSession, type Session } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { genTasksColl } from '@/lib/studio/gen-mongo';
import { persistFromUrl } from '@/lib/studio/persist';
import { getVideoTask, isSuccess, isTerminal, extractVideoUrl } from '@/lib/studio/gateway';
import { syncEditJob } from '@/lib/studio/edit-task';
import { notifyGen } from '@/lib/studio/notify';
import type { GenStatus } from '@/lib/studio/gen-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

function canSee(doc: any, s: Session): boolean {
  return s.role === 'admin' || doc.username === s.username || (Array.isArray(doc.shared_with) && doc.shared_with.includes(s.username));
}
function mapStatus(u: string): GenStatus {
  if (isSuccess(u)) return 'completed';
  if (u === 'failed') return 'failed';
  if (u === 'cancelled') return 'cancelled';
  if (u === 'queued') return 'queued';
  return 'running';
}

async function load(taskId: string) {
  const coll = await genTasksColl();
  let _id: any;
  try { _id = new ObjectId(taskId); } catch { return { coll, doc: null as any, _id: null }; }
  const doc = await coll.findOne({ _id } as any);
  return { coll, doc, _id };
}

export async function GET(_req: NextRequest, ctx: { params: { taskId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { coll, doc, _id } = await load(ctx.params.taskId);
  if (!doc) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (!canSee(doc, session)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  // 已终态 / 图片任务 / 无上游 id → 直接回当前状态
  if (doc.kind !== 'video' || isTerminal(doc.status) || !doc.upstream_task_id) {
    return NextResponse.json({ task: { ...doc, _id: String(doc._id) } });
  }

  if (doc.mode === 'edit') {
    const synced = await syncEditJob(session.username, doc.upstream_task_id, session.role === 'admin');
    if (synced.status >= 400) {
      return NextResponse.json(synced.body, { status: synced.status });
    }
    const fresh = await coll.findOne({ _id } as any);
    return NextResponse.json({ task: { ...(fresh || doc), _id: String(doc._id) } });
  }

  let patch: any = { updated_at: new Date() };
  try {
    const t = await getVideoTask(doc.upstream_task_id);
    const status = mapStatus(t.status || 'running');
    patch.status = status;
    patch.progress = typeof t.progress === 'number' ? t.progress : doc.progress;
    if (t.usage) patch.usage = t.usage;
    if (status === 'completed') {
      const url = extractVideoUrl(t);
      if (url) {
        patch.upstream_url = url;
        try {
          patch.outputs = [await persistFromUrl(url, `studio_vid_${Date.now()}.mp4`, 'video/mp4')];
        } catch (e: any) {
          // 转存失败：降级保留上游链（24h），不丢任务；标 error 提示重试
          patch.outputs = [url];
          patch.error = `transcode failed: ${String(e?.message || e).slice(0, 300)}`;
        }
      }
      patch.completed_at = new Date();
    } else if (status === 'failed') {
      patch.error = 'upstream failed';
      patch.completed_at = new Date();
    }
  } catch (e: any) {
    // 上游查询失败：不改状态，只记一次软错误，前端继续轮询
    patch.poll_error = String(e?.message || e).slice(0, 200);
  }

  await coll.updateOne({ _id } as any, { $set: patch } as any);
  // 首次翻终态 → 推飞书(此处 doc 必为非终态,见上方 early-return,故不会重复通知)
  if (patch.status === 'completed') void notifyGen(`✅ vibix 视频完成 | ${(doc as any).username || '?'} | ${(patch.outputs && patch.outputs[0]) || ''}`);
  else if (patch.status === 'failed') void notifyGen(`❌ vibix 视频失败 | ${(doc as any).username || '?'} | ${patch.error || ''}`);
  return NextResponse.json({ task: { ...doc, ...patch, _id: String(doc._id) } });
}

export async function DELETE(req: NextRequest, ctx: { params: { taskId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  const { coll, doc, _id } = await load(ctx.params.taskId);
  if (!doc) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (!canSee(doc, session)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (isTerminal(doc.status)) return NextResponse.json({ task: { ...doc, _id: String(doc._id) } });
  await coll.updateOne({ _id } as any, { $set: { status: 'cancelled', updated_at: new Date(), completed_at: new Date() } } as any);
  return NextResponse.json({ ok: true, task: { ...doc, status: 'cancelled', _id: String(doc._id) } });
}
