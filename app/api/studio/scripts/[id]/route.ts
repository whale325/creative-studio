// PATCH  /api/studio/scripts/[id]  — modify shared_with / topic on an existing script
// DELETE /api/studio/scripts/[id]  — delete a script
//
// Ownership rules:
//   - creator (`created_by === session.username`) can modify own scripts
//   - admin can modify any script
//   - others get 403 (even if they're in shared_with — read-only access)

import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { scriptsCollection } from '@/lib/studio/mongo';
import {
  HOOK_KEYS, FILMING_KEYS, PACKAGING_KEYS, STRUCTURE_KEYS, SELLPOINT_KEYS, FORMAT_KEYS,
  type ScriptVariant, type HookKey, type FilmingKey, type PackagingKey,
  type StructureKey, type SellpointKey, type FormatKey,
} from '@/lib/studio/types';

const MAX_VARIANTS = 8;
const TONE_VALUES = ['urgent', 'suspense', 'direct', 'empathy', 'contrast'] as const;
const APP_VALUES  = ['newsbreak', 'local-all'] as const;

function sanitizeVariantsInline(raw: unknown): ScriptVariant[] {
  if (!Array.isArray(raw)) return [];
  const out: ScriptVariant[] = [];
  for (const v of raw.slice(0, MAX_VARIANTS)) {
    const o = v as any;
    const genre: HookKey = (HOOK_KEYS as readonly string[]).includes(o?.genre) ? o.genre : 'breaking';
    const filming = (FILMING_KEYS as readonly string[]).includes(o?.filming) ? o.filming as FilmingKey : undefined;
    const packaging = (PACKAGING_KEYS as readonly string[]).includes(o?.packaging) ? o.packaging as PackagingKey : undefined;
    const structure = (STRUCTURE_KEYS as readonly string[]).includes(o?.structure) ? o.structure as StructureKey : undefined;
    const sellpoint = (SELLPOINT_KEYS as readonly string[]).includes(o?.sellpoint) ? o.sellpoint as SellpointKey : undefined;
    const format = (FORMAT_KEYS as readonly string[]).includes(o?.format) ? o.format as FormatKey : undefined;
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

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function tryObjectId(id: string): ObjectId | null {
  // mongodb@3.7 ObjectId.isValid is on the runtime class but missing from
  // this driver's .d.ts. Cast to any so we keep the cheap pre-check; if
  // it's gone at runtime too, the new ObjectId(id) throw fallback covers us.
  try {
    if (!(ObjectId as any).isValid?.(id)) return null;
    return new ObjectId(id);
  } catch { return null; }
}

async function loadOwnedScript(id: string, username: string, isAdmin: boolean) {
  const oid = tryObjectId(id);
  if (!oid) return { error: 'invalid id', status: 400, doc: null as any };
  const coll = await scriptsCollection();
  const doc: any = await coll.findOne({ _id: oid } as any);
  if (!doc) return { error: 'not found', status: 404, doc: null as any };
  const isOwner = doc.created_by === username;
  if (!isOwner && !isAdmin) return { error: 'forbidden: not the creator', status: 403, doc: null as any };
  return { error: null, status: 200, doc, coll, oid };
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  const { id } = await ctx.params;
  const loaded = await loadOwnedScript(id, session.username, session.role === 'admin');
  if (loaded.error) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  const { coll, oid } = loaded as Required<typeof loaded>;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const set: Record<string, unknown> = { updated_at: new Date() };

  // shared_with — replace whole list (simple semantic for now). Same validation
  // as POST: dedup, trim, drop self, cap 20.
  if (Array.isArray(body?.shared_with)) {
    set.shared_with = [...new Set(
      (body.shared_with as unknown[])
        .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        .map((u) => u.trim().slice(0, 40))
        .filter((u) => u !== loaded.doc.created_by),
    )].slice(0, 20);
  }

  // topic rename — only if explicit string given.
  if (typeof body?.topic === 'string') {
    set.topic = body.topic.slice(0, 200);
  }

  // app — restrict to enum.
  if (typeof body?.app === 'string' && (APP_VALUES as readonly string[]).includes(body.app)) {
    set.app = body.app;
  }

  // tone — restrict to enum.
  if (typeof body?.tone === 'string' && (TONE_VALUES as readonly string[]).includes(body.tone)) {
    set.tone = body.tone;
  }

  // duration — 10-60s clamp.
  if (Number.isFinite(body?.duration)) {
    set.duration = Math.max(10, Math.min(60, Math.round(body.duration)));
  }

  // genres — replace whole list, filter to valid HookKeys, cap 10.
  if (Array.isArray(body?.genres)) {
    set.genres = (body.genres as unknown[])
      .filter((g): g is string => typeof g === 'string' && (HOOK_KEYS as readonly string[]).includes(g))
      .slice(0, 10);
  }

  // variants — replace whole array, sanitized. Most common path for library
  // table inline edit (changing structure/sellpoint/filming/packaging on each
  // variant) just sends the full variants[] back.
  if (Array.isArray(body?.variants)) {
    const cleaned = sanitizeVariantsInline(body.variants);
    if (cleaned.length === 0) {
      return NextResponse.json({ error: 'variants empty after sanitize' }, { status: 400 });
    }
    set.variants = cleaned;
  }

  if (Object.keys(set).length === 1) {
    return NextResponse.json({ error: 'nothing to update' }, { status: 400 });
  }

  await coll.updateOne({ _id: oid } as any, { $set: set } as any);
  return NextResponse.json({ ok: true, updated: Object.keys(set).filter(k => k !== 'updated_at') });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  const { id } = await ctx.params;
  const loaded = await loadOwnedScript(id, session.username, session.role === 'admin');
  if (loaded.error) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  const { coll, oid } = loaded as Required<typeof loaded>;

  await coll.deleteOne({ _id: oid } as any);
  return NextResponse.json({ ok: true });
}
