// POST /api/internal/canary — synthetic stability probe (the shared primitive for
// canary + dependency health + concurrency load + status panel).
//
// Exercises the REAL critical path that users hit when they "generate":
//   icloudsky image gen → S3 persist → S3 read-back, plus mongo + disk health.
// Budget/quota EXEMPT (does NOT go through createGenTask), so it never eats the
// user-facing daily cap. Secret-guarded (x-reconcile-secret); middleware lets
// /api/internal/* through. Each run is appended to kv_studio_canary for the
// status endpoint / uptime panel. The cron (canary-cron.sh) calls this and alerts.
//
//   curl -X POST -H "x-reconcile-secret: $RECONCILE_SECRET" http://localhost/api/internal/canary

import { NextRequest, NextResponse } from 'next/server';
import { statfs } from 'node:fs/promises';
import { generateImages } from '@/lib/studio/gateway';
import { persistFromUrl, persistFromB64 } from '@/lib/studio/persist';
import { canaryColl } from '@/lib/studio/gen-mongo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const CANARY_PROMPT = 'a plain solid blue circle centered on a white background, minimal, no text';

async function diskPct(): Promise<number | null> {
  try {
    const s = await statfs('/');
    return Math.round((1 - s.bavail / s.blocks) * 100);
  } catch { return null; }
}

export async function POST(req: NextRequest) {
  const secret = process.env.RECONCILE_SECRET;
  if (!secret) return NextResponse.json({ error: 'canary disabled (no RECONCILE_SECRET)' }, { status: 503 });
  if (req.headers.get('x-reconcile-secret') !== secret) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const startedAt = new Date();
  const result: any = {
    ts: startedAt, ok: false,
    gen_ms: null, s3_ok: false, mongo_ok: false, disk_pct: null, error: null,
  };

  // cheap dependency checks first (don't depend on the paid gen)
  let coll: any;
  try { coll = await canaryColl(); await coll.estimatedDocumentCount(); result.mongo_ok = true; }
  catch (e: any) { result.error = `mongo: ${String(e?.message || e).slice(0, 200)}`; }
  result.disk_pct = await diskPct();

  // the real critical path: icloudsky gen → S3 persist → S3 read-back.
  // A quota/403/balance failure surfaces here as the gen error — that IS the
  // "icloudsky out of money" alert, no separate balance endpoint needed.
  try {
    const t0 = Date.now();
    const img = await generateImages({
      model: process.env.IMAGE_MODEL || 'gpt-image-2',
      prompt: CANARY_PROMPT, n: 1, size: '1024x1024', quality: 'low', output_format: 'png',
    });
    result.gen_ms = Date.now() - t0;
    const first = img.images?.[0];
    let url: string | undefined;
    if (first?.b64_json) url = await persistFromB64(first.b64_json, `canary_${Date.now()}.png`, 'image/png');
    else if (first?.url) url = await persistFromUrl(first.url, `canary_${Date.now()}.png`, 'image/png');
    result.output = url || null;
    if (url) {
      const head = await fetch(url, { method: 'HEAD' }).catch(() => null);
      result.s3_ok = !!(head && head.ok);
    }
    result.ok = result.mongo_ok && result.s3_ok && !!url;
  } catch (e: any) {
    result.error = `gen: ${String(e?.message || e).slice(0, 300)}`;
    result.ok = false;
  }

  try { if (coll) await coll.insertOne(result); } catch { /* best effort */ }
  return NextResponse.json(result, { status: result.ok ? 200 : 503 });
}
