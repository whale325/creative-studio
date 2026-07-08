// GET /api/create/edit/jobs/[jobId] — 轮询剪辑 job，完成时把成片回写统一库
// 返回 { status, progress, output_url, error, task }；studio 轮询。
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { canVideo } from '@/lib/studio/perms';
import { syncEditJob } from '@/lib/studio/edit-task';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, ctx: { params: { jobId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!canVideo(session)) return NextResponse.json({ error: '无后期剪辑权限' }, { status: 403 });
  const { status, body } = await syncEditJob(session.username, ctx.params.jobId, session.role === 'admin');
  return NextResponse.json(body, { status });
}
