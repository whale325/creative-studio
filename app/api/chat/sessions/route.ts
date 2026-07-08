// GET /api/chat/sessions?app=<app>&limit=<N>
//
// Unified history list across all 4 chat apps (monitor-ask / dispatch-ask /
// studio / agent-poc). Returns the calling user's recent sessions in that
// app, sorted by last-updated desc.
//
// Why one shared route instead of one per app:
//   - The frontend ChatHistoryDrawer is shared; one fetch endpoint keeps the
//     drawer simple ("`/api/chat/sessions?app=${currentApp}`")
//   - The session_id space is UUID across all four (no risk of collision)
//   - Future "search all my chats" feature just drops the `?app=` filter
//
// Auth: admin only (matches the chat stream routes).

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

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

interface SessionSummary {
  session_id: string;
  title: string;
  message_count: number;
  last_user_message_preview: string;
  total_tokens: number;
  total_cost_usd: number;
  /** v2026-05-28 · user-defined tags for searching/grouping chat history */
  tags: string[];
  created_at: string;   // ISO
  updated_at: string;   // ISO
}

function err(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return err(401, 'unauthorized');
  const url = new URL(req.url);
  const appRaw = (url.searchParams.get('app') || '').trim();
  if (!CHAT_APPS.includes(appRaw as ChatApp)) {
    return err(400, `invalid app. Expected one of: ${CHAT_APPS.join(', ')}`);
  }
  const app = appRaw as ChatApp;
  // v2026-05-28 · studio app 对 user role 开放(配合 shared_with 授权机制),
  // 其他 3 chat app 仍 admin-only(基础设施类对话不开授权)。
  if (app !== 'studio' && session.role !== 'admin') return err(403, 'forbidden: admin only for this chat app');

  let limit = Number(url.searchParams.get('limit') || DEFAULT_LIMIT);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  if (limit > MAX_LIMIT) limit = MAX_LIMIT;

  // v2026-05-28 · search + tag filter (B 路径 · chat 历史升级为主权数据库)
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const tagFilter = (url.searchParams.get('tag') || '').trim().slice(0, 40);

  const coll = await chatSessionsCollByApp(app);

  // v2026-05-28 · 权限:
  //  - studio app: shared_with 也算可见 (剧本工作台 admin 给 aaa 全权授权场景)
  //  - 其他 3 app: 严格 owner-only,不放宽
  const baseQuery: Record<string, unknown> = app === 'studio'
    ? { $or: [{ username: session.username }, { shared_with: session.username }] }
    : { username: session.username };
  // tag filter: mongo $eq 兼容性强 (wire v4 友好)
  if (tagFilter) baseQuery.tags = tagFilter;

  // Pull projection to avoid streaming full messages[] just for the list view.
  // Note: we still grab the full messages array so 服务端可以做全文搜索
  // (mongo 3.4 wire v4 没有 $text 索引能力可靠;在 JS 层 filter 简单可控).
  const docs = await withMongoRetry(async () =>
    (coll as any)
      .find(baseQuery)
      .project({
        session_id: 1,
        title: 1,
        messages: 1,
        total_tokens: 1,
        total_cost_usd: 1,
        tags: 1,
        created_at: 1,
        updated_at: 1,
      })
      .sort({ updated_at: -1 })
      // 搜索模式下抓更多再 filter,否则容易 miss
      .limit(q ? Math.max(limit, 200) : limit)
      .toArray(),
  );

  // q 命中规则: title 含 q 或 messages[*].content 含 q (大小写不敏感)
  const needle = q.toLowerCase();
  const matched = q
    ? docs.filter((d: any) => {
        if (String(d.title || '').toLowerCase().includes(needle)) return true;
        const msgs = Array.isArray(d.messages) ? d.messages : [];
        for (const m of msgs) {
          if (String(m?.content || '').toLowerCase().includes(needle)) return true;
        }
        return false;
      }).slice(0, limit)
    : docs;

  const summaries: SessionSummary[] = matched.map((d: any) => {
    const messages = Array.isArray(d.messages) ? d.messages : [];
    let lastUser = '';
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') {
        lastUser = String(messages[i]?.content || '');
        break;
      }
    }
    return {
      session_id: String(d.session_id || ''),
      title: String(d.title || '(未命名)'),
      message_count: messages.length,
      last_user_message_preview: lastUser.length > 120 ? lastUser.slice(0, 120) + '…' : lastUser,
      total_tokens: Number(d.total_tokens ?? 0),
      total_cost_usd: Number(d.total_cost_usd ?? 0),
      tags: Array.isArray(d.tags) ? d.tags.filter((t: any): t is string => typeof t === 'string') : [],
      created_at: (d.created_at instanceof Date ? d.created_at : new Date(d.created_at)).toISOString(),
      updated_at: (d.updated_at instanceof Date ? d.updated_at : new Date(d.updated_at)).toISOString(),
    };
  });

  return new Response(JSON.stringify({ app, count: summaries.length, q, tag: tagFilter, sessions: summaries }), {
    headers: { 'content-type': 'application/json' },
  });
}
