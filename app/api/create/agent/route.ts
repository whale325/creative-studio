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
  // 每日对话配额（防 token 失控）。admin 豁免；env STUDIO_DAILY_AGENT_CAP（默认 60 次/天）≤0=不限。
  // in-memory 24h 滚动窗（重启重置）——对话是 sonnet 规划、单价低，够用。
  const agentCap = Number(process.env.STUDIO_DAILY_AGENT_CAP ?? 60);
  if (session.role !== 'admin' && Number.isFinite(agentCap) && agentCap > 0) {
    const daily = check(`studio-agent-daily:${session.username}`, agentCap, 24 * 60 * 60_000);
    if (!daily.allowed) return NextResponse.json({ error: `今日 AI 对话已达上限（${agentCap} 次/天）。明天再试或联系管理员。` }, { status: 429 });
  }

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  const history: ChatMessage[] = msgs
    .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m?.content === 'string')
    .map((m: any) => ({ role: m.role as 'user' | 'assistant', content: String(m.content).slice(0, 4000) }))
    .slice(-12);
  if (!history.length) return NextResponse.json({ error: '空对话' }, { status: 400 });

  // 选中素材上下文（前端传来：用户在历史里勾选的已完成素材）
  const selected = Array.isArray(body?.selected)
    ? body.selected
        .filter((s: any) => s && typeof s.id === 'string' && typeof s.kind === 'string')
        .slice(0, 12)
        .map((s: any) => ({ id: s.id, kind: s.kind, prompt: typeof s.prompt === 'string' ? s.prompt.slice(0, 200) : undefined, url: typeof s.url === 'string' ? s.url : undefined }))
    : [];

  // 后期剪辑附加素材(CTA 落地页/画中画/BGM…),传给 agent 按口语填进剪辑模块 config
  const attachments = Array.isArray(body?.attachments)
    ? body.attachments
        .filter((a: any) => a && typeof a.url === 'string' && a.url)
        .slice(0, 8)
        .map((a: any) => ({
          url: a.url,
          label: typeof a.label === 'string' ? a.label.slice(0, 60) : undefined,
          type: typeof a.type === 'string' ? a.type : undefined,
          role: typeof a.role === 'string' ? a.role.slice(0, 40) : undefined,
        }))
    : [];

  try {
    const r = await runAgent(history, selected, attachments);
    // 权限门控：无视频/剪辑权限者不给 video / edit 方案
    if ((r.plan?.kind === 'video' || r.plan?.kind === 'edit') && !canVideo(session)) {
      r.plan = null;
      r.reply = '你当前没有视频/剪辑权限，我可以帮你生成图片——要不要换成图片方案？';
    }
    return NextResponse.json(r);
  } catch (e: any) {
    return NextResponse.json({ error: 'agent 调用失败：' + String(e?.message || e).slice(0, 300) }, { status: 502 });
  }
}
