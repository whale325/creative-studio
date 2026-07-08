// 真人形象 ID 审核（火山方舟「私域虚拟人像素材资产库」人物审核前置 · 指南 §5.2.0）
//   POST  /api/realperson — 提交真人素材，进入审核（status=submitted）
//   GET   /api/realperson — 列出我的真人记录（admin 看全部）
//   PATCH /api/realperson — admin 审核：approve/reject + 回填火山资产库 ID / 资产 ID
//
// 注：火山侧真正的资产库创建 + 人物审核是平台运营/admin 行为；本接口建模我们这侧的
// 生命周期，volcano_asset_library_id / volcano_asset_id 由 admin（或后续集成）回填。

import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { realPersonColl, studioAssetsColl } from '@/lib/studio/gen-mongo';
import { persistFromB64, persistFromUrl } from '@/lib/studio/persist';
import type { RealPersonDoc, RealPersonStatus, StudioAssetDoc } from '@/lib/studio/gen-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  const rl = check(`studio-rp:${session.username}`, 10, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '提交过于频繁，稍后再试' }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  const name = String(body?.name || '').trim().slice(0, 80) || `真人_${Date.now()}`;
  const now = new Date();

  // 收集真人素材：支持 b64 上传 或 已有公网 url
  const photo_urls: string[] = [];
  const b64s: string[] = Array.isArray(body?.photos) ? body.photos.filter((x: any) => typeof x === 'string').slice(0, 8) : [];
  const urls: string[] = Array.isArray(body?.photo_urls) ? body.photo_urls.filter((x: any) => typeof x === 'string' && x.startsWith('http')).slice(0, 8) : [];
  try {
    for (let i = 0; i < b64s.length; i++) photo_urls.push(await persistFromB64(b64s[i], `rp_${now.getTime()}_${i}.png`, 'image/png'));
    for (const u of urls) photo_urls.push(await persistFromUrl(u, `rp_${now.getTime()}_${photo_urls.length}.png`, 'image/png'));
  } catch (e: any) {
    return NextResponse.json({ error: `素材转存失败: ${String(e?.message || e).slice(0, 300)}` }, { status: 502 });
  }

  const tags: string[] = Array.isArray(body?.tags)
    ? body.tags.filter((t: any) => typeof t === 'string').map((t: string) => t.slice(0, 30)).slice(0, 10)
    : [];

  const doc: RealPersonDoc = {
    name,
    photo_urls,
    status: 'submitted',
    volcano_asset_library_id: null,
    volcano_asset_id: null,
    default_prompt: typeof body?.default_prompt === 'string' ? body.default_prompt.slice(0, 1000) : '',
    tags,
    reviewed_by: null,
    reviewed_at: null,
    submitted_by: session.username,
    created_at: now,
    updated_at: now,
  };
  const rpColl = await realPersonColl();
  const r = await rpColl.insertOne(doc as any);
  const rpId = String((r as any).insertedId);

  // 同步进资产库（person 类，locked 直到 approved）
  const asset: StudioAssetDoc = {
    kind: 'person',
    name,
    url: photo_urls[0] || '',
    default_prompt: doc.default_prompt || '',
    tags: ['真人', ...tags],
    source: 'uploaded',
    realperson_id: rpId,
    username: session.username,
    created_at: now,
    updated_at: now,
  };
  await (await studioAssetsColl()).insertOne(asset as any);

  return NextResponse.json({ ok: true, realperson: { ...doc, _id: rpId } });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const coll = await realPersonColl();
  const query = session.role === 'admin' ? {} : { submitted_by: session.username };
  const docs = await coll.find(query as any).sort({ created_at: -1 } as any).limit(100).toArray();
  return NextResponse.json({ items: docs.map((d: any) => ({ ...d, _id: String(d._id) })) });
}

export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'admin only' }, { status: 403 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const id = String(body?.id || '');
  const action = body?.action;
  if (!id || (action !== 'approve' && action !== 'reject')) {
    return NextResponse.json({ error: 'expected { id, action: approve|reject }' }, { status: 400 });
  }
  const status: RealPersonStatus = action === 'approve' ? 'approved' : 'rejected';
  const set: any = {
    status,
    reviewed_by: session.username,
    reviewed_at: new Date(),
    updated_at: new Date(),
    review_comment: typeof body?.comment === 'string' ? body.comment.slice(0, 500) : '',
  };
  if (action === 'approve') {
    set.volcano_asset_library_id = typeof body?.volcano_asset_library_id === 'string' ? body.volcano_asset_library_id.slice(0, 120) : null;
    set.volcano_asset_id = typeof body?.volcano_asset_id === 'string' ? body.volcano_asset_id.slice(0, 120) : null;
    if (!set.volcano_asset_id) {
      return NextResponse.json({ error: 'approve 需要 volcano_asset_id（火山审核通过后的资产 ID）' }, { status: 400 });
    }
  }
  const coll = await realPersonColl();
  let _id: any;
  try { _id = new ObjectId(id); } catch { return NextResponse.json({ error: 'invalid id' }, { status: 400 }); }
  const r = await coll.updateOne({ _id } as any, { $set: set } as any);
  if (!(r as any).matchedCount) return NextResponse.json({ error: 'not found' }, { status: 404 });
  return NextResponse.json({ ok: true, id, status });
}
