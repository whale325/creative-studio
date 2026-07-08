// GET /api/internal/status — stability snapshot from recent canary runs.
// Powers the "分享网址前看一眼" panel + external uptime scraping.
// Secret-guarded (x-reconcile-secret); middleware lets /api/internal/* through.
//
//   curl -H "x-reconcile-secret: $RECONCILE_SECRET" http://localhost/api/internal/status

import { NextRequest, NextResponse } from 'next/server';
import { canaryColl } from '@/lib/studio/gen-mongo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function pct(n: number, d: number) { return d ? Math.round((n / d) * 1000) / 10 : null; }

export async function GET(req: NextRequest) {
  const secret = process.env.RECONCILE_SECRET;
  if (!secret) return NextResponse.json({ error: 'status disabled' }, { status: 503 });
  if (req.headers.get('x-reconcile-secret') !== secret) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const coll = await canaryColl();
  const recent = await coll.find({} as any).sort({ ts: -1 } as any).limit(100).toArray();
  if (!recent.length) return NextResponse.json({ up: null, note: 'no canary runs yet' });

  const last = recent[0];
  const oks = recent.filter((r: any) => r.ok).length;
  const genMs = recent.map((r: any) => r.gen_ms).filter((x: any) => typeof x === 'number').sort((a: number, b: number) => a - b);
  const p95 = genMs.length ? genMs[Math.min(genMs.length - 1, Math.floor(genMs.length * 0.95))] : null;

  return NextResponse.json({
    up: last.ok,                                   // 当前是否健康
    uptime_pct: pct(oks, recent.length),           // 最近 N 次成功率
    samples: recent.length,
    last_ok_at: (recent.find((r: any) => r.ok) || {}).ts || null,
    last_run: { ts: last.ts, ok: last.ok, gen_ms: last.gen_ms, s3_ok: last.s3_ok, mongo_ok: last.mongo_ok, disk_pct: last.disk_pct, error: last.error },
    gen_ms_p95: p95,
    gen_ms_median: genMs.length ? genMs[Math.floor(genMs.length / 2)] : null,
  });
}
