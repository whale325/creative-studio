// /api/studio/scripts
//   POST  — 存一个剧本(变体集合)到 kv_scripts
//   GET   — 列出当前用户的剧本库(最近 N 条)
//
// 鉴权:登录即可(创作产出按 created_by 隔离);POST 走 CSRF 守卫.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { scriptsCollection } from '@/lib/studio/mongo';
import {
  HOOK_KEYS, FILMING_KEYS, PACKAGING_KEYS, STRUCTURE_KEYS, SELLPOINT_KEYS, FORMAT_KEYS,
  type HookKey, type AppKey, type ScriptVariant, type ScriptDoc,
  type FilmingKey, type PackagingKey, type StructureKey, type SellpointKey, type FormatKey,
} from '@/lib/studio/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LIST_LIMIT = 50;
const MAX_VARIANTS = 8;

function sanitizeVariants(raw: unknown): ScriptVariant[] {
  if (!Array.isArray(raw)) return [];
  const out: ScriptVariant[] = [];
  for (const v of raw.slice(0, MAX_VARIANTS)) {
    const o = v as any;
    const genre: HookKey = (HOOK_KEYS as readonly string[]).includes(o?.genre) ? o.genre : 'breaking';
    // filming / packaging optional — backwards-compatible. If agent forgot the
    // field, leave it undefined; only validate when the agent actually sent a
    // value (drop unknown keys silently rather than fallback to a default that
    // would lie to downstream).
    const filming: FilmingKey | undefined =
      (FILMING_KEYS as readonly string[]).includes(o?.filming) ? o.filming : undefined;
    const packaging: PackagingKey | undefined =
      (PACKAGING_KEYS as readonly string[]).includes(o?.packaging) ? o.packaging : undefined;
    const structure: StructureKey | undefined =
      (STRUCTURE_KEYS as readonly string[]).includes(o?.structure) ? o.structure : undefined;
    const sellpoint: SellpointKey | undefined =
      (SELLPOINT_KEYS as readonly string[]).includes(o?.sellpoint) ? o.sellpoint : undefined;
    const format: FormatKey | undefined =
      (FORMAT_KEYS as readonly string[]).includes(o?.format) ? o.format : undefined;
    out.push({
      id: String(o?.id || `v${out.length + 1}`).slice(0, 40),
      genre,
      badge: o?.badge ? String(o.badge).slice(0, 20) : undefined,
      hook: String(o?.hook || '').slice(0, 800),
      impact: String(o?.impact || '').slice(0, 1200),
      proof: String(o?.proof || '').slice(0, 1200),
      cta: String(o?.cta || '').slice(0, 400),
      ...(o?.emotion_arc ? { emotion_arc: String(o.emotion_arc).slice(0, 200) } : {}),
      shots: Number.isFinite(o?.shots) ? Math.max(1, Math.min(12, Math.round(o.shots))) : 6,
      ...(filming ? { filming } : {}),
      ...(packaging ? { packaging } : {}),
      ...(structure ? { structure } : {}),
      ...(sellpoint ? { sellpoint } : {}),
      ...(format ? { format } : {}),
    });
  }
  return out;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const variants = sanitizeVariants(body?.variants);
  if (variants.length === 0) return NextResponse.json({ error: 'no variants to save' }, { status: 400 });

  const app: AppKey = body?.app === 'local-all' ? 'local-all' : 'newsbreak';
  const genres: HookKey[] = Array.isArray(body?.genres)
    ? body.genres.filter((g: any) => (HOOK_KEYS as readonly string[]).includes(g)).slice(0, 10)
    : [...new Set(variants.map(v => v.genre))];

  // shared_with — username list the script is shared to. Validate array of
  // strings, dedup, drop creator (redundant), trim, cap 20 grantees per script.
  const sharedWith: string[] = Array.isArray(body?.shared_with)
    ? [...new Set(
        (body.shared_with as unknown[])
          .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
          .map((u) => u.trim().slice(0, 40))
          .filter((u) => u !== session.username),
      )].slice(0, 20)
    : [];

  const now = new Date();
  const doc: ScriptDoc = {
    topic: String(body?.topic || '').slice(0, 200),
    app,
    duration: Number.isFinite(body?.duration) ? Math.max(10, Math.min(60, Math.round(body.duration))) : 30,
    tone: ['urgent', 'suspense', 'direct', 'empathy', 'contrast'].includes(body?.tone) ? body.tone : 'urgent',
    genres,
    variants,
    created_by: session.username,
    shared_with: sharedWith,
    created_at: now,
    updated_at: now,
    model: typeof body?.model === 'string' ? body.model.slice(0, 60) : undefined,
    source_session_id: typeof body?.source_session_id === 'string' ? body.source_session_id.slice(0, 80) : undefined,
  };

  const coll = await scriptsCollection();
  const r = await coll.insertOne(doc as any);
  return NextResponse.json({ ok: true, _id: String((r as any).insertedId) });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const coll = await scriptsCollection();
  // admin: full visibility (sees every user's scripts) — problem 4.
  // user: own scripts + scripts explicitly shared TO me via shared_with.
  // Problem 3 enables this — admin can save with shared_with=[some_user] and
  // that user will see the script in their own list view.
  const query = session.role === 'admin'
    ? {}
    : { $or: [
        { created_by: session.username },
        { shared_with: session.username },
      ] };
  const docs = await coll.find(query as any).sort({ created_at: -1 } as any).limit(LIST_LIMIT).toArray();
  const items = docs.map((d: any) => ({
    _id: String(d._id),
    topic: d.topic,
    app: d.app,
    duration: d.duration,
    tone: d.tone,
    genres: d.genres || [],
    variants: d.variants || [],
    created_by: d.created_by,
    shared_with: d.shared_with || [],
    created_at: d.created_at,
  }));
  return NextResponse.json({ items });
}
