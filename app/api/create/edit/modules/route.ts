// GET /api/create/edit/modules — 代理 ad-engine /video_agent/modules
// 返回后期剪辑模块清单 + 每模块 config JSON-schema(驱动 studio 模块化可视面板)。
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { canVideo } from '@/lib/studio/perms';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BASE = (process.env.VIDEO_AGENT_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!canVideo(session)) return NextResponse.json({ error: '无后期剪辑权限' }, { status: 403 });
  try {
    const r = await fetch(`${BASE}/video_agent/modules`, { cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    return NextResponse.json(j, { status: r.status });
  } catch (e: any) {
    return NextResponse.json({ error: `剪辑引擎不可达：${e?.message || e}` }, { status: 502 });
  }
}
