// POST /api/agent — 即梦式 Agent 多轮对话（理解→出方案卡，前端确认后再调 /api/generate）

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { canVideo } from '@/lib/studio/perms';
import { runAgent } from '@/lib/studio/agent';
import type { ChatMessage } from '@/lib/studio/gateway';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 90;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  const rl = check(`studio-agent:${session.username}`, 30, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '对话过于频繁，稍后再试' }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  const history: ChatMessage[] = msgs
    .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m?.content === 'string')
    .map((m: any) => ({ role: m.role as 'user' | 'assistant', content: String(m.content).slice(0, 4000) }))
    .slice(-12);
  if (!history.length) return NextResponse.json({ error: '空对话' }, { status: 400 });

  try {
    const r = await runAgent(history);
    // 权限门控：无视频权限者不给 video 方案
    if (r.plan?.kind === 'video' && !canVideo(session)) {
      r.plan = null;
      r.reply = '你当前没有视频生成权限，我可以帮你生成图片——要不要换成图片方案？';
    }
    return NextResponse.json(r);
  } catch (e: any) {
    return NextResponse.json({ error: 'agent 调用失败：' + String(e?.message || e).slice(0, 300) }, { status: 502 });
  }
}
