// POST /api/studio/grant-access
//   Body: { usernames: string[], include_scripts?: bool, include_chats?: bool }
//
// 把 admin 名下所有 kv_scripts (剧本库) + kv_studio_chat_sessions
// (剧本工作台对话历史) 的 shared_with 字段批量 $addToSet 上指定 username 列表。
//
// 不影响其他 chat collection (agent-poc / monitor-ask / dispatch-ask) — 这些
// 是基础设施 / 数据查询类对话,不属于剧本创作工作流,按 owner-only 隔离。
//
// 权限:admin only,自我授权(给自己加自己)被无声跳过。
//
// 返回:{ ok, scripts_updated, chats_updated, granted_to }

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { scriptsCollection } from '@/lib/studio/mongo';
import { studioChatSessionsColl } from '@/lib/monitor/mongo';
import { withMongoRetry } from '@/lib/mongo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_GRANTEES = 20;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'admin only' }, { status: 403 });

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  if (!Array.isArray(body?.usernames)) {
    return NextResponse.json({ error: 'expected { usernames: string[] }' }, { status: 400 });
  }
  // sanitize:dedup + trim + drop self + cap
  const grantees = [...new Set(
    (body.usernames as unknown[])
      .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      .map((u) => u.trim().slice(0, 40))
      .filter((u) => u !== session.username),
  )].slice(0, MAX_GRANTEES);

  if (grantees.length === 0) {
    return NextResponse.json({ error: 'no valid grantee usernames' }, { status: 400 });
  }

  const includeScripts = body.include_scripts !== false;  // 默认 true
  const includeChats = body.include_chats !== false;       // 默认 true

  let scriptsUpdated = 0;
  let chatsUpdated = 0;

  if (includeScripts) {
    const scripts = await scriptsCollection();
    // $addToSet + $each — 追加不重复,不影响已存在的 shared_with 数据
    const r = await withMongoRetry(async () =>
      (scripts as any).updateMany(
        { created_by: session.username },
        { $addToSet: { shared_with: { $each: grantees } }, $set: { updated_at: new Date() } },
      ),
    );
    scriptsUpdated = (r as any).modifiedCount ?? 0;
  }

  if (includeChats) {
    const chats = await studioChatSessionsColl();
    const r = await withMongoRetry(async () =>
      (chats as any).updateMany(
        { username: session.username },
        { $addToSet: { shared_with: { $each: grantees } }, $set: { updated_at: new Date() } },
      ),
    );
    chatsUpdated = (r as any).modifiedCount ?? 0;
  }

  return NextResponse.json({
    ok: true,
    granted_to: grantees,
    scripts_updated: scriptsUpdated,
    chats_updated: chatsUpdated,
    note: '只对剧本库 + 剧本工作台对话历史生效。投放助手/监控/调度对话不在此范围。被授权用户只读,不能改/删 admin 的内容。',
  });
}

// DELETE /api/studio/grant-access?usernames=aaa,bbb
// 批量撤销授权 — 把指定 usernames 从所有 admin owned 的 shared_with 中移除
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'admin only' }, { status: 403 });

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  const url = new URL(req.url);
  const raw = (url.searchParams.get('usernames') || '').trim();
  if (!raw) return NextResponse.json({ error: 'missing ?usernames=' }, { status: 400 });
  const targets = [...new Set(raw.split(',').map(u => u.trim()).filter(Boolean))];
  if (targets.length === 0) return NextResponse.json({ error: 'no valid usernames' }, { status: 400 });

  const scripts = await scriptsCollection();
  const chats = await studioChatSessionsColl();
  const [r1, r2] = await Promise.all([
    withMongoRetry(async () => (scripts as any).updateMany(
      { created_by: session.username },
      { $pull: { shared_with: { $in: targets } }, $set: { updated_at: new Date() } },
    )),
    withMongoRetry(async () => (chats as any).updateMany(
      { username: session.username },
      { $pull: { shared_with: { $in: targets } }, $set: { updated_at: new Date() } },
    )),
  ]);
  return NextResponse.json({
    ok: true,
    revoked_from: targets,
    scripts_updated: (r1 as any).modifiedCount ?? 0,
    chats_updated: (r2 as any).modifiedCount ?? 0,
  });
}
