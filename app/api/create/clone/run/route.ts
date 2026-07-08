// GET /api/create/clone/run?video=<path> — 返回一次爆款克隆的真蓝图(CloneRun)。
//
// 动真格:只认 skill 三件套(blueprint+gen_plan+character_bible)。可读 → adaptRun() → 真 CloneRun
//   (source:'skill');否则 { ok:false, error } —— **绝不回退 fixture/mock**,前端据此诚实报错。
// 鉴权:任意已登录用户可用(与 StudioShell 全员可见的克隆 tab 一致);仅未登录 401。

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { adaptRun } from '@/lib/studio/clone-adapter';
import { readRunBundle, isVideoOwnedBy } from '@/lib/studio/clone-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const video = req.nextUrl.searchParams.get('video');
  if (!video) return NextResponse.json({ ok: false, error: '缺 video 参数:先投喂并拆解' }, { status: 400 });
  // owner 隔离(F2 IDOR):非 admin 只能读自己 owner 命名空间下的 run 蓝图。
  if (!isVideoOwnedBy(video, session.username, session.role === 'admin')) {
    return NextResponse.json({ ok: false, error: '无权访问该克隆产物' }, { status: 403 });
  }

  const r = await readRunBundle(video);
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error || '尚无拆解产物,请先完成拆解' }, { status: 404 });

  try {
    return NextResponse.json({ ok: true, run: adaptRun(r.bundle), source: 'skill' });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: `蓝图映射失败:${String(e?.message || e).slice(0, 300)}` }, { status: 500 });
  }
}
