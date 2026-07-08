// GET /api/chat/sessions/[id]/export?app=<app>&format=markdown
//
// 把一个 chat session 导出成 markdown 文件 — 用户可以下载到本地、贴到
// Notion / Obsidian / 飞书,作为"主权数据"的载体。
//
// 设计原则(B 路径):chat 历史是主权数据库,导出能力 = 让用户随时把对话
// 沉淀成可分享的文档,不被锁在 mongo 里。
//
// format: 当前只支持 'markdown' (默认)。后续可以加 json / pdf。

import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth';
import {
  chatSessionsCollByApp,
  CHAT_APPS,
  type ChatApp,
} from '@/lib/monitor/mongo';
import { withMongoRetry } from '@/lib/mongo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_LABEL: Record<ChatApp, string> = {
  'monitor-ask': '监控问数据',
  'dispatch-ask': '调度助手',
  'studio': '剧本工作台',
  'agent-poc': '投放助手',
};

function errResp(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function pickApp(req: NextRequest): ChatApp | null {
  const url = new URL(req.url);
  const appRaw = (url.searchParams.get('app') || '').trim();
  return CHAT_APPS.includes(appRaw as ChatApp) ? (appRaw as ChatApp) : null;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return errResp(401, 'unauthorized');
  const app = pickApp(req);
  if (!app) return errResp(400, `invalid or missing ?app=. Expected one of: ${CHAT_APPS.join(', ')}`);
  if (app !== 'studio' && session.role !== 'admin') return errResp(403, 'forbidden: admin only for this chat app');

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return errResp(400, 'invalid session id format');

  // v2026-05-28 · studio 启用 shared_with read 放宽,其他 owner-only
  const coll = await chatSessionsCollByApp(app);
  const filter: any = app === 'studio'
    ? { session_id: id, $or: [{ username: session.username }, { shared_with: session.username }] }
    : { session_id: id, username: session.username };
  const doc = await withMongoRetry(async () => coll.findOne(filter));
  if (!doc) return errResp(404, 'session not found (or not yours)');

  const messages = Array.isArray(doc.messages) ? doc.messages : [];
  const tags = Array.isArray((doc as any).tags) ? (doc as any).tags as string[] : [];
  const title = String(doc.title || '(未命名会话)');
  const createdAt = doc.created_at instanceof Date ? doc.created_at : new Date(doc.created_at as any);
  const updatedAt = doc.updated_at instanceof Date ? doc.updated_at : new Date(doc.updated_at as any);

  // 渲染 markdown
  const lines: string[] = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`> **${APP_LABEL[app]}** · 共 ${messages.length} 条消息 · ${Math.floor(messages.length / 2)} 轮对话`);
  lines.push(`> 创建于 ${createdAt.toISOString()} · 最后更新 ${updatedAt.toISOString()}`);
  if (tags.length > 0) lines.push(`> 标签: ${tags.map(t => `\`${t}\``).join(' · ')}`);
  lines.push(`> session_id: \`${id}\``);
  lines.push('');
  lines.push('---');
  lines.push('');

  let turn = 0;
  for (const m of messages) {
    if (m.role === 'user') turn++;
    const label = m.role === 'user' ? `👤 USER · 轮 ${turn}` : `🤖 ASSISTANT · 轮 ${turn}`;
    lines.push(`### ${label}`);
    lines.push('');
    lines.push(String((m as any).content || ''));
    lines.push('');
  }

  const body = lines.join('\n');
  const safeFilename = title.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 60);
  return new Response(body, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(safeFilename)}.md`,
    },
  });
}
