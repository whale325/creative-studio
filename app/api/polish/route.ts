// POST /api/polish — AI 润色提示词（调 gateway chatCompletion，返回润色后的 prompt）
// 对齐 create-prototype 原型 textarea 内「✨ AI 润色」按钮。

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { chatCompletion, type ChatMessage } from '@/lib/studio/gateway';
import { CONTENT_REDLINES_BLOCK, scanContentRedlines } from '@/lib/studio/content-redlines';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const POLISH_MODEL = process.env.AGENT_MODEL || 'claude-sonnet-4-6';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  const rl = check(`studio-polish:${session.username}`, 30, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '润色过于频繁，稍后再试' }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const raw = String(body?.prompt || '').trim().slice(0, 2000);
  const kind = body?.kind === 'video' ? 'video' : 'image';
  if (!raw) return NextResponse.json({ error: '请先输入描述' }, { status: 400 });
  // 服务端硬过滤(F4):命中违禁词直接拒,不浪费一次 LLM 调用,也不把违规词喂进润色链路。
  const redline = scanContentRedlines(raw);
  if (redline.blocked) return NextResponse.json({ error: `描述触碰内容红线(${redline.category}),请调整后再润色` }, { status: 400 });

  const base = kind === 'video'
    ? '你是顶级 AI 视频提示词专家。把用户的简短描述扩写成一条高质量中文视频生成提示词：补充镜头运动、光影、氛围、画面质感与节奏，保持用户原意与主体不变。只输出润色后的提示词本身，不要解释、不要引号、不要任何前缀。'
    : '你是顶级 AI 图像提示词专家。把用户的简短描述扩写成一条高质量中文图像生成提示词：补充构图、光影、色调、材质与风格细节，保持用户原意与主体不变。只输出润色后的提示词本身，不要解释、不要引号、不要任何前缀。';
  // 内容红线注入(F4):润色不得把违规描述"洗"成更专业的违规素材。
  const sys = `${base}\n\n${CONTENT_REDLINES_BLOCK}\n若原始描述触碰以上红线,不要润色,只回复一句拒绝说明 + 合规改向。`;

  try {
    const out = await chatCompletion(
      [{ role: 'system', content: sys }, { role: 'user', content: `原始描述：${raw}` }] as ChatMessage[],
      POLISH_MODEL,
      { temperature: 0.7, max_tokens: 600 },
    );
    const polished = String(out || '').trim().replace(/^["「『]|["」』]$/g, '').trim();
    if (!polished) return NextResponse.json({ error: '润色无返回，请重试' }, { status: 502 });
    return NextResponse.json({ ok: true, prompt: polished.slice(0, 4000) });
  } catch (e: any) {
    return NextResponse.json({ error: '润色失败：' + String(e?.message || e).slice(0, 300) }, { status: 502 });
  }
}
