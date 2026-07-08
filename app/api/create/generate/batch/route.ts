// POST /api/generate/batch — 批量生成（最多 40 条 fan-out，复用 createGenTask）
//   body: { items: [{ kind, mode, model?, prompt, params?, references? } ...] }
//   逐条 parse+validate（含视频权限门控），合法的创建任务，非法的进 rejected。
//   返回 { ok, batch_id, created:[{index,_id,status}], rejected:[{index,error}] }

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { canGenerate, canVideo } from '@/lib/studio/perms';
import { parseSpec, validateSpec, createGenTask } from '@/lib/studio/create-task';
import { spendGuard } from '@/lib/studio/spend-guard';
import { checkGlobalBudget } from '@/lib/budget';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_BATCH = 40;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  if (!canGenerate(session)) return NextResponse.json({ error: '你的账号没有生成权限（图片/视频均需授权）' }, { status: 403 });

  // 成本闸(F3):限流 + 全局日预算(与单发 generate 同口径,不豁免 admin)。一次 batch 可 fan-out
  // 多个 task,故循环内还会每 N 条复查预算,防单次 batch 冲穿全局闸。
  const guard = await spendGuard({ rlKey: `studio-batch:${session.username}`, rlLimit: 15, rlWindowMs: 5 * 60_000 });
  if (guard) return NextResponse.json({ error: guard.error, ...guard.extra }, { status: guard.status });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const itemsRaw = Array.isArray(body?.items) ? body.items : null;
  if (!itemsRaw || itemsRaw.length === 0) return NextResponse.json({ error: 'expected { items: [...] }' }, { status: 400 });
  if (itemsRaw.length > MAX_BATCH) return NextResponse.json({ error: `批量最多 ${MAX_BATCH} 条` }, { status: 400 });

  const batch_id = `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const created: { index: number; ok: boolean; _id?: string; status?: string }[] = [];
  const rejected: { index: number; error: string }[] = [];

  // 串行 fan-out：视频是快速异步提交；图片同步出图较慢，批量图片建议小批。
  const BUDGET_RECHECK_EVERY = 10;     // 每成功落 N 个 task 复查一次全局预算
  let okCreated = 0;
  let budgetExhausted = false;
  for (let i = 0; i < itemsRaw.length; i++) {
    if (budgetExhausted) { rejected.push({ index: i, error: '今日生成额度已用完,请明天再来' }); continue; }
    const spec = parseSpec({ ...itemsRaw[i], batch_id });
    if ('error' in spec) { rejected.push({ index: i, error: spec.error }); continue; }
    const v = validateSpec(spec);
    if (v) { rejected.push({ index: i, error: v.error }); continue; }
    if (spec.kind === 'video' && !canVideo(session)) { rejected.push({ index: i, error: '无视频生成权限' }); continue; }
    // 循环内复查:createGenTask 每次落库都推高 checkGlobalBudget 的 used,不复查则单次 batch 可越闸。
    if (okCreated > 0 && okCreated % BUDGET_RECHECK_EVERY === 0) {
      const b = await checkGlobalBudget().catch(() => ({ ok: true, used: 0, cap: 0 }));
      if (!b.ok) { budgetExhausted = true; rejected.push({ index: i, error: '今日生成额度已用完,请明天再来' }); continue; }
    }
    try {
      const r = await createGenTask(session.username, spec, { quotaExempt: session.role === 'admin', isAdmin: session.role === 'admin' });
      created.push({ index: i, ok: r.ok, _id: r.task?._id, status: r.task?.status });
      if (r.ok) okCreated += 1;
    } catch (e: any) {
      rejected.push({ index: i, error: String(e?.message || e).slice(0, 200) });
    }
  }

  return NextResponse.json({ ok: created.length > 0, batch_id, created, rejected });
}
