// POST /api/generate — 创建单个图片/视频生成任务（复用 lib/studio/create-task 共享核心）
// GET  /api/generate — 列出我可见的任务

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { genTasksColl } from '@/lib/studio/gen-mongo';
import { canSeeAll, canGenerate, canVideo } from '@/lib/studio/perms';
import { parseSpec, validateSpec, createGenTask } from '@/lib/studio/create-task';
import { checkGlobalBudget } from '@/lib/budget';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const LIST_LIMIT = 100;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  const rl = check(`studio-gen:${session.username}`, 100, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '生成请求过于频繁，稍后再试', retry_after_ms: rl.retryAfterMs }, { status: 429 });

  // 鉴权 gate（从 create-task 上移到路由层，便于内部白名单 / 外部匿名两套 app 各自管控）。
  if (!canGenerate(session)) return NextResponse.json({ error: '你的账号没有生成权限（图片/视频均需授权）' }, { status: 403 });

  // 外部页全局日预算护栏：防匿名整体刷爆 icloudsky token。
  const budget = await checkGlobalBudget();
  if (!budget.ok) return NextResponse.json({ error: '今日生成额度已用完，请明天再来', used: budget.used, cap: budget.cap }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const spec = parseSpec(body);
  if ('error' in spec) return NextResponse.json({ error: spec.error }, { status: spec.status });
  const v = validateSpec(spec);
  if (v) return NextResponse.json({ error: v.error }, { status: v.status });
  if (spec.kind === 'video' && !canVideo(session)) return NextResponse.json({ error: '无视频生成权限' }, { status: 403 });

  let r;
  try {
    r = await createGenTask(session.username, spec, { quotaExempt: session.role === 'admin', isAdmin: session.role === 'admin' });
  } catch (e: any) {
    // createGenTask 在 return 前会读/写 mongo（checkDailyQuota + insertOne）。
    // 生产 mongo 走 app→ssh -R 反向隧道→笔记本→Corplink→真 mongo，链路任一段断
    // （隧道掉线 / Tailscale 路径 down / VPN 断）都会让这里抛错。不让它变成裸 500，
    // 返回明确可读错误，前端展示成 “数据库暂时不可用” 而不是 “HTTP 500”。
    const msg = String(e?.message || e);
    console.error('[create/generate] createGenTask failed:', msg);
    return NextResponse.json(
      { error: '生成服务暂时不可用（数据库连接异常，多为 mongo 隧道抖动），请稍后重试。', detail: msg.slice(0, 300) },
      { status: 503 },
    );
  }
  return NextResponse.json({ ok: r.ok, task: r.task }, { status: r.status });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const coll = await genTasksColl();
    const query = canSeeAll(session)
      ? {}
      : { $or: [{ username: session.username }, { shared_with: session.username }] };
    const docs = await coll.find(query as any).sort({ created_at: -1 } as any).limit(LIST_LIMIT).toArray();
    return NextResponse.json({ items: docs.map((d: any) => ({ ...d, _id: String(d._id) })), degraded: false });
  } catch (e: any) {
    const msg = String(e?.message || e);
    console.error('[create/generate] list failed:', msg);
    return NextResponse.json({ items: [], degraded: true, error: '任务列表暂时不可用（数据库连接异常）', detail: msg.slice(0, 240) });
  }
}
