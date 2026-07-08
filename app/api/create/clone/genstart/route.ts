// POST /api/create/clone/genstart — 启动**异步**真生成(baseline 复刻基线 / render 替换出片)。
//   { video, mode:'baseline'|'render', unitIds?(baseline), faces?(render), maxGen?, fidelityMin? }
// 真出片分钟级 >> Cloudflare 100s,故 detached 起 job 立即返回 { ok, started, total };前端轮询 genstatus。
// 任意已登录用户 + csrf。dry-run/预览走 render 路由(generate:false);这里恒真生成(花钱)。
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { checkGlobalBudget } from '@/lib/budget';
import { startGenJob, patchGenPlanFaces, createCloneTask, type FacePick } from '@/lib/studio/clone-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  // 防刷:真出片烧云天额度。① 每人 6 次 / 10min ② 全局日预算护栏(admin 豁免)。
  const rl = check(`clone-gen:${session.username}`, 6, 10 * 60_000);
  if (!rl.allowed) return NextResponse.json({ ok: false, error: '出片请求过于频繁,稍后再试', retry_after_ms: rl.retryAfterMs }, { status: 429 });
  if (session.role !== 'admin') {
    const budget = await checkGlobalBudget().catch(() => ({ ok: true, used: 0, cap: 0 }));
    if (!budget.ok) return NextResponse.json({ ok: false, error: '今日出片额度已用完,请明天再来', used: budget.used, cap: budget.cap }, { status: 429 });
  }

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const video = typeof body?.video === 'string' ? body.video.trim() : '';
  const mode = body?.mode === 'baseline' || body?.mode === 'render' ? body.mode : '';
  if (!video) return NextResponse.json({ ok: false, error: '缺 video(先投喂并拆解)' }, { status: 400 });
  if (!mode) return NextResponse.json({ ok: false, error: "mode 需为 'baseline' 或 'render'" }, { status: 400 });

  const fidelityMin = Number.isFinite(body?.fidelityMin) ? body.fidelityMin : 75;
  let args: string[];
  let total: number;

  if (mode === 'baseline') {
    const ids = Array.isArray(body?.unitIds) ? body.unitIds.map((x: any) => String(x)).filter(Boolean) : [];
    if (!ids.length) return NextResponse.json({ ok: false, error: '缺 unitIds(代表单元)' }, { status: 400 });
    total = Math.min(ids.length, 6);
    args = ['--units', ids.join(','), '--max-gen', String(total), '--fidelity-min', String(fidelityMin), '--generate'];
  } else {
    // render:先把选脸写回 gen_plan 锁脸(R7),再全片生成。
    const faces: FacePick[] = Array.isArray(body?.faces)
      ? body.faces.filter((f: any) => f && typeof f.charId === 'string')
        .map((f: any) => ({ charId: f.charId, faceUrl: typeof f.faceUrl === 'string' ? f.faceUrl : undefined, assetId: typeof f.assetId === 'string' ? f.assetId : undefined }))
      : [];
    await patchGenPlanFaces(video, faces);
    total = Number.isFinite(body?.maxGen) ? Math.max(1, Math.min(30, body.maxGen)) : 6;
    args = ['--max-gen', String(total), '--fidelity-min', String(fidelityMin), '--generate'];
  }

  const r = await startGenJob(video, args, total);
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error || '启动失败' }, { status: 500 });

  // 异步持久化契约:落一条 running 任务记录,让刷新/退页后能经 GET /tasks 重新发现、
  // 由 reconciler 后台续。mongo 抖动不阻塞出片(job 已在盘上跑),best-effort。
  let taskId: string | undefined;
  try { taskId = String((await createCloneTask(session.username, { video, mode, total }))._id); }
  catch { /* mongo 隧道抖动:任务文件系统标记仍在,reconciler 兜底前不影响本次轮询 */ }

  return NextResponse.json({ ok: true, started: true, mode, total, taskId });
}
