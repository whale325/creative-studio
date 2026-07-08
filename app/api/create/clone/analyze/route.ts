// POST /api/create/clone/analyze — 真拆解:在服务器上跑 viral-shot-breakdown skill 的**单个阶段**。
//   { video, stage }  stage ∈ probe | transcribe | vision | synthesize | bible | gen_plan
// 前端按顺序逐个调(probe→…→gen_plan),每个阶段一个请求 → 每个都 <100s,绕开 Cloudflare 100s 网关超时
//   (整链同步会 >100s 撞 524,见记忆 create.vibix intermittent stall)。
// 全链跑完后,run 路由读 <run>/{blueprint,gen_plan,character_bible}.json → adaptRun 出真 CloneRun。
// 任意阶段失败 → { ok:false, stage, error },前端诚实报错,绝不回退 fixture。任意登录用户可用 + csrf。
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { runSkill, startStageJob, readStageJob } from '@/lib/studio/clone-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// 合法阶段 → skill 子命令(与 skills-hub/viral-shot-breakdown/run 的 case 对齐)。
const STAGES = new Set(['probe', 'transcribe', 'vision', 'synthesize', 'bible', 'gen_plan']);
// 同步阶段超时:留在 Cloudflare 100s 网关墙内提前失败,给出可读 error 而非 524 空白。
const STAGE_TIMEOUT_MS = 95_000;
// 重阶段:分钟级(bible 每角色 gpt-image-2 生图 + createAsset 轮询),95s 同步必爆 →
// 走异步 job(POST async:true 启动,GET 轮询),绕 Cloudflare 100s。
const ASYNC_STAGES = new Set(['bible']);

// POST { video, stage, async? }:async=true 且为重阶段 → detached 启动 job 立即返回;否则同步跑。
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const video = typeof body?.video === 'string' ? body.video.trim() : '';
  const stage = typeof body?.stage === 'string' ? body.stage.trim() : '';
  if (!video) return NextResponse.json({ ok: false, error: '缺 video 路径(先投喂)' }, { status: 400 });
  if (!STAGES.has(stage)) return NextResponse.json({ ok: false, error: `未知 stage:${stage}` }, { status: 400 });

  // 异步启动:前端随后 GET 轮询本路由拿进度。
  if (body?.async === true && ASYNC_STAGES.has(stage)) {
    const r = await startStageJob(video, stage);
    if (!r.ok) return NextResponse.json({ ok: false, stage, error: r.error || `启动 ${stage} 失败` });
    return NextResponse.json({ ok: true, stage, started: true, async: true });
  }

  const r = await runSkill(stage, video, [], { timeoutMs: STAGE_TIMEOUT_MS });
  if (!r.ok) {
    return NextResponse.json({ ok: false, stage, error: r.error || `stage ${stage} 失败`, stderr: (r.stderr || '').slice(-600) });
  }
  return NextResponse.json({ ok: true, stage, stdout: (r.stdout || '').slice(-400) });
}

// GET ?video=&stage= — 轮询异步阶段 job:{ state: idle|running|done|failed, error? }。
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const video = req.nextUrl.searchParams.get('video') || '';
  const stage = req.nextUrl.searchParams.get('stage') || '';
  if (!video) return NextResponse.json({ ok: false, error: '缺 video' }, { status: 400 });
  if (!STAGES.has(stage)) return NextResponse.json({ ok: false, error: `未知 stage:${stage}` }, { status: 400 });

  const job = await readStageJob(video, stage);
  return NextResponse.json({ ok: job.state !== 'failed', stage, ...job });
}
