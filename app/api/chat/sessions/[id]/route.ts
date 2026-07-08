// GET    /api/chat/sessions/[id]?app=<app>  → full messages of one session
// DELETE /api/chat/sessions/[id]?app=<app>  → delete this session
//
// Sister of /api/chat/sessions (list). The drawer calls GET when the user
// clicks a row to load that conversation back into the panel, and DELETE
// from the row's × button to drop a session permanently.
//
// Auth: admin only + ownership check (must match session's `username`).

import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth';
import {
  chatSessionsCollByApp,
  CHAT_APPS,
  type ChatApp,
} from '@/lib/monitor/mongo';
import { withMongoRetry } from '@/lib/mongo';
import { csrfGuard } from '@/lib/csrf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function err(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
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
  if (!session) return err(401, 'unauthorized');
  const app = pickApp(req);
  if (!app) return err(400, `invalid or missing ?app=. Expected one of: ${CHAT_APPS.join(', ')}`);
  // v2026-05-28 · studio 对 user role 开放(shared_with 授权机制),其他 3 个 admin-only
  if (app !== 'studio' && session.role !== 'admin') return err(403, 'forbidden: admin only for this chat app');

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return err(400, 'invalid session id format');

  // v2026-05-28 · studio 启用 shared_with read 放宽,其他 owner-only
  const coll = await chatSessionsCollByApp(app);
  const filter: any = app === 'studio'
    ? { session_id: id, $or: [{ username: session.username }, { shared_with: session.username }] }
    : { session_id: id, username: session.username };
  const doc = await withMongoRetry(async () => coll.findOne(filter));
  if (!doc) return err(404, 'session not found (or not yours)');

  return new Response(JSON.stringify({
    app,
    session_id: doc.session_id,
    title: doc.title,
    messages: doc.messages || [],
    total_tokens: doc.total_tokens || 0,
    total_cost_usd: doc.total_cost_usd || 0,
    created_at: (doc.created_at instanceof Date ? doc.created_at : new Date(doc.created_at)).toISOString(),
    updated_at: (doc.updated_at instanceof Date ? doc.updated_at : new Date(doc.updated_at)).toISOString(),
  }), {
    headers: { 'content-type': 'application/json' },
  });
}

// v2026-05-28 · PATCH {tags: string[]} 给 session 打标签
// Used by ChatHistoryDrawer for "🏷 加 tag" — 用户给 chat 历史归类/筛选用。
// 单次替换整个 tags 数组(简单语义);后端 dedup + trim + cap 8 个 tag。
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return err(401, 'unauthorized');
  const csrfBlock = csrfGuard(req);
  if (csrfBlock) return csrfBlock;
  const app = pickApp(req);
  if (!app) return err(400, `invalid or missing ?app=. Expected one of: ${CHAT_APPS.join(', ')}`);
  // v2026-05-28 · 写操作:其他 3 app admin-only;studio 由 ownership filter
  // (`username: session.username`) 自然兜底 — aaa 不是 owner → matchedCount=0 → 404
  if (app !== 'studio' && session.role !== 'admin') return err(403, 'forbidden: admin only for this chat app');

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return err(400, 'invalid session id format');

  let body: any;
  try { body = await req.json(); } catch { return err(400, 'invalid json'); }

  if (!Array.isArray(body?.tags)) return err(400, 'expected { tags: string[] }');
  const cleanTags = [...new Set(
    (body.tags as unknown[])
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .map((t) => t.trim().slice(0, 30)),
  )].slice(0, 8);

  const coll = await chatSessionsCollByApp(app);
  const r = await withMongoRetry(async () =>
    coll.updateOne(
      { session_id: id, username: session.username } as any,
      { $set: { tags: cleanTags, updated_at: new Date() } } as any,
    ),
  );
  if ((r as any).matchedCount === 0) return err(404, 'session not found (or not yours)');

  return new Response(JSON.stringify({ ok: true, tags: cleanTags }), {
    headers: { 'content-type': 'application/json' },
  });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return err(401, 'unauthorized');
  const csrfBlock = csrfGuard(req);
  if (csrfBlock) return csrfBlock;
  const app = pickApp(req);
  if (!app) return err(400, `invalid or missing ?app=. Expected one of: ${CHAT_APPS.join(', ')}`);
  // v2026-05-28 · 同 PATCH:其他 3 app admin-only;studio ownership filter 兜底
  if (app !== 'studio' && session.role !== 'admin') return err(403, 'forbidden: admin only for this chat app');

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return err(400, 'invalid session id format');

  const coll = await chatSessionsCollByApp(app);
  // Ownership-scoped delete. If id matches but username doesn't, we return
  // 404 not 403 — leaks less about other users' session ids.
  const r = await withMongoRetry(async () =>
    coll.deleteOne({ session_id: id, username: session.username } as any),
  );
  if (r.deletedCount === 0) return err(404, 'session not found (or not yours)');

  return new Response(JSON.stringify({ ok: true, deleted: 1 }), {
    headers: { 'content-type': 'application/json' },
  });
}
