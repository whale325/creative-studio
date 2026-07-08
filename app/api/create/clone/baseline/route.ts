// POST /api/create/clone/baseline — 第4步:复刻基线(拿标准答案)。
//
// 调 `generate --units <代表单元 ids>` 忠实复刻代表单元(不替换)+ fidelity 自检 → 复刻度。
// **默认 dry-run**:无 body.generate===true 不加 `--generate`,不真花钱(AC A8)。
// 真生成才有分数(读 generation_report.json);dry-run / skill 失败 → score:null,前端本地估算兜底。
// admin-only。
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { runSkill, readGenReport } from '@/lib/studio/clone-skill';
import { spendGuard } from '@/lib/studio/spend-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const video = typeof body?.video === 'string' ? body.video.trim() : '';
  if (!video) return NextResponse.json({ error: 'expected { video }' }, { status: 400 });

  const ids = Array.isArray(body?.unitIds) ? body.unitIds.map((x: any) => String(x)).filter(Boolean) : [];
  if (!ids.length) return NextResponse.json({ error: 'expected { unitIds: [...] }' }, { status: 400 });

  const generate = body?.generate === true;            // 显式才真花钱
  // 成本闸(F3):仅在真生成(generate=true,烧 token)时收口限流 + 全局预算(admin 豁免预算)。
  // dry-run 不花钱不拦,避免误伤预览。与 genstart 同口径。
  if (generate) {
    const guard = await spendGuard({ rlKey: `clone-gen:${session.username}`, rlLimit: 30, rlWindowMs: 10 * 60_000, exemptBudget: session.role === 'admin' });
    if (guard) return NextResponse.json({ ok: false, error: guard.error, ...guard.extra }, { status: guard.status });
  }
  const maxGen = Number.isFinite(body?.maxGen) ? Math.max(1, Math.min(6, body.maxGen)) : ids.length;
  const fidelityMin = Number.isFinite(body?.fidelityMin) ? body.fidelityMin : 75;

  const args = ['--units', ids.join(','), '--max-gen', String(maxGen), '--fidelity-min', String(fidelityMin)];
  if (generate) args.push('--generate');

  const res = await runSkill('generate', video, args, { timeoutMs: generate ? 290_000 : 60_000 });
  if (!res.ok) {
    // 优雅:本地 key 失效 / 无产物 → ok:false(HTTP 200,不崩),前端本地估算兜底。
    return NextResponse.json({ ok: false, dryRun: !generate, score: null, perUnit: [], error: res.error, stdout: res.stdout });
  }

  let perUnit: { id: number | string | undefined; overall: number | null; verdict?: string }[] = [];
  let score: number | null = null;
  if (generate) {
    const rep = await readGenReport(video);
    if (rep) {
      perUnit = rep.map((r) => ({ id: r.unit_id ?? r.shot_id, overall: r.fidelity?.overall ?? null, verdict: r.fidelity?.verdict }));
      const nums = perUnit.map((p) => p.overall).filter((n): n is number => typeof n === 'number');
      score = nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
    }
  }
  return NextResponse.json({ ok: true, dryRun: !generate, score, perUnit, stdout: res.stdout });
}
