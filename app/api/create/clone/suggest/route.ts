// POST /api/create/clone/suggest — 真 AI 补镜副驾(分析蓝图给一个缺失镜头建议)。
//   { title, units:[{id,beat,scene,vo,dur}] } → { ok, suggestion } | { ok:false, error }
// 纯文本 LLM($很少),不出片;速率限制防刷。任意已登录用户 + csrf。
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { suggestShot, type SuggestUnitInput } from '@/lib/studio/clone-suggest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 90;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  // 文本 LLM 便宜但仍限流:每人 10 次 / 5min。
  const rl = check(`clone-suggest:${session.username}`, 10, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '补镜建议过于频繁,稍后再试', retry_after_ms: rl.retryAfterMs }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const title = typeof body?.title === 'string' ? body.title : '克隆';
  const units: SuggestUnitInput[] = Array.isArray(body?.units)
    ? body.units.filter((u: any) => u && typeof u.id === 'string').map((u: any) => ({
      id: String(u.id), beat: String(u.beat || ''), scene: String(u.scene || ''), vo: String(u.vo || ''), dur: Number(u.dur) || 3,
    }))
    : [];
  if (!units.length) return NextResponse.json({ ok: false, error: '缺 units(先拆解出蓝图)' }, { status: 400 });

  const s = await suggestShot(title, units);
  if ('error' in s) return NextResponse.json({ ok: false, error: s.error }, { status: 502 });
  return NextResponse.json({ ok: true, suggestion: s });
}
