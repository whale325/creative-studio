// POST /api/create/clone/render — 第5步:替换变种(出 NewsBreak 新片)。
//
// 先把前端选脸(faces)写回 gen_plan.json 锁脸(R7:reference_image / asset_id),再调
// `generate` 全片生成带替换。**默认 dry-run**(无 body.generate===true 不真花钱,AC A8)。
// 真生成才有骨架保持度分数(generation_report.json)。admin-only。
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { runSkill, readGenReport, patchGenPlanFaces, type FacePick } from '@/lib/studio/clone-skill';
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

  const generate = body?.generate === true;
  // 成本闸(F3):仅真生成(generate=true)收口限流 + 全局预算(admin 豁免预算);dry-run 不拦。与 genstart 同口径。
  if (generate) {
    const guard = await spendGuard({ rlKey: `clone-gen:${session.username}`, rlLimit: 30, rlWindowMs: 10 * 60_000, exemptBudget: session.role === 'admin' });
    if (guard) return NextResponse.json({ ok: false, error: guard.error, ...guard.extra }, { status: guard.status });
  }
  const maxGen = Number.isFinite(body?.maxGen) ? Math.max(1, Math.min(30, body.maxGen)) : 6;
  const fidelityMin = Number.isFinite(body?.fidelityMin) ? body.fidelityMin : 75;

  // R7 锁脸透传:faces=[{charId, faceUrl?, assetId?}] → gen_plan.json units 的 ref_url/ref_asset_id。
  const faces: FacePick[] = Array.isArray(body?.faces)
    ? body.faces
      .filter((f: any) => f && typeof f.charId === 'string')
      .map((f: any) => ({ charId: f.charId, faceUrl: typeof f.faceUrl === 'string' ? f.faceUrl : undefined, assetId: typeof f.assetId === 'string' ? f.assetId : undefined }))
    : [];
  const facePatch = await patchGenPlanFaces(video, faces);

  const args = ['--max-gen', String(maxGen), '--fidelity-min', String(fidelityMin)];
  if (generate) args.push('--generate');

  const res = await runSkill('generate', video, args, { timeoutMs: generate ? 290_000 : 60_000 });
  if (!res.ok) {
    return NextResponse.json({ ok: false, dryRun: !generate, score: null, perUnit: [], facesPatched: facePatch.patched, error: res.error, stdout: res.stdout });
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
  return NextResponse.json({ ok: true, dryRun: !generate, score, perUnit, facesPatched: facePatch.patched, stdout: res.stdout });
}
