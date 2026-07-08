// POST /api/create/edit/jobs — 提交剪辑 job + 落统一库（mode='edit'，英文后缀命名）
// body: { source_video_url, source_task_id?, steps:[{module,config}] } → { job_id, status, task }
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { canVideo } from '@/lib/studio/perms';
import { createEditTask } from '@/lib/studio/edit-task';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  if (!canVideo(session)) return NextResponse.json({ error: '无后期剪辑权限' }, { status: 403 });
  const rl = check(`studio-edit:${session.username}`, 20, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '剪辑请求过于频繁，稍后再试' }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  if (!body?.source_video_url || !Array.isArray(body?.steps) || body.steps.length === 0) {
    return NextResponse.json({ error: '需要 source_video_url 和非空 steps' }, { status: 400 });
  }
  const r = await createEditTask(session.username, {
    source_video_url: String(body.source_video_url),
    source_task_id: typeof body.source_task_id === 'string' ? body.source_task_id : undefined,
    steps: body.steps,
    operation: body.operation && typeof body.operation === 'object' ? body.operation : undefined,
  });
  if (!r.ok) return NextResponse.json({ error: r.error || '剪辑任务创建失败' }, { status: r.status });
  return NextResponse.json({ job_id: r.job_id, status: r.task?.status, task: r.task });
}
