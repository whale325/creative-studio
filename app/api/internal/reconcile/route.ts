// POST /api/internal/reconcile — server-side watchdog for stranded gen tasks.
//
// Driven by a localhost cron on the EC2 (every couple minutes), NOT by the
// browser. Auth is a shared secret header so it can't be triggered publicly:
//   curl -X POST -H "x-reconcile-secret: $RECONCILE_SECRET" http://localhost/api/internal/reconcile
// Returns 503 when RECONCILE_SECRET is unset (feature disabled), 401 on mismatch.

import { NextRequest, NextResponse } from 'next/server';
import { reconcileStuckVideoTasks, reconcileStuckCloneTasks } from '@/lib/studio/reconcile';
import { resumeApprovedDetours } from '@/lib/studio/create-task';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

export async function POST(req: NextRequest) {
  const secret = process.env.RECONCILE_SECRET;
  if (!secret) return NextResponse.json({ error: 'reconcile disabled (no RECONCILE_SECRET)' }, { status: 503 });
  if (req.headers.get('x-reconcile-secret') !== secret) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  try {
    const result = await reconcileStuckVideoTasks();
    // 真人无感编排续投:admin 过审的 pending_review 视频自动续跑
    let detour: any = null;
    try { detour = await resumeApprovedDetours(); } catch (e: any) { detour = { error: String(e?.message || e).slice(0, 200) }; }
    // 爆款克隆任务收口:关页面后的孤儿 detached job,凭文件状态写回 completed/failed
    let clone: any = null;
    try { clone = await reconcileStuckCloneTasks(); } catch (e: any) { clone = { error: String(e?.message || e).slice(0, 200) }; }
    return NextResponse.json({ ok: true, ...result, detour, clone });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 });
  }
}
