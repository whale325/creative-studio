// 工坊资产库（kv_studio_assets）
//   GET  /api/assets[?kind=image|video|audio|person] — 列出我的资产（admin 看全部）
//   POST /api/assets — 上传素材自动入库（b64 或公网 url），带默认提示词 + 标签

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { studioAssetsColl } from '@/lib/studio/gen-mongo';
import { persistFromB64, persistFromBuffer, persistFromUrl } from '@/lib/studio/persist';
import type { StudioAssetDoc } from '@/lib/studio/gen-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const KINDS = ['image', 'video', 'audio', 'person'] as const;

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const kind = new URL(req.url).searchParams.get('kind');
  const coll = await studioAssetsColl();
  const base: any = session.role === 'admin' ? {} : { username: session.username };
  if (kind && (KINDS as readonly string[]).includes(kind)) base.kind = kind;
  const docs = await coll.find(base).sort({ created_at: -1 } as any).limit(200).toArray();
  return NextResponse.json({ items: docs.map((d: any) => ({ ...d, _id: String(d._id) })) });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  const rl = check(`studio-asset:${session.username}`, 30, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '上传过于频繁，稍后再试' }, { status: 429 });

  let body: any = {};
  let file: File | null = null;
  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    try {
      const form = await req.formData();
      file = form.get('file') instanceof File ? form.get('file') as File : null;
      body = {
        kind: String(form.get('kind') || ''),
        name: String(form.get('name') || file?.name || ''),
        default_prompt: String(form.get('default_prompt') || ''),
        tags: String(form.get('tags') || ''),
      };
    } catch {
      return NextResponse.json({ error: 'invalid form data' }, { status: 400 });
    }
  } else {
    try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  }

  const kind = (KINDS as readonly string[]).includes(body?.kind) ? body.kind : 'image';
  const now = new Date();
  const mime = kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'image/png';
  const ext = kind === 'video' ? 'mp4' : kind === 'audio' ? 'mp3' : 'png';

  let url = '';
  try {
    if (file) url = await persistFromBuffer(Buffer.from(await file.arrayBuffer()), body?.name || `studio_asset_${now.getTime()}.${ext}`, file.type || mime);
    else if (typeof body?.b64 === 'string' && body.b64) url = await persistFromB64(body.b64, `studio_asset_${now.getTime()}.${ext}`, mime);
    else if (typeof body?.url === 'string' && body.url.startsWith('http')) url = await persistFromUrl(body.url, `studio_asset_${now.getTime()}.${ext}`, mime);
    else return NextResponse.json({ error: '需要 file、b64 或 url' }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: `入库失败: ${String(e?.message || e).slice(0, 300)}` }, { status: 502 });
  }

  const doc: StudioAssetDoc = {
    kind,
    name: String(body?.name || `素材_${now.getTime()}`).slice(0, 100),
    url,
    // TODO（seam）：默认提示词后续接视觉模型自动反推；现支持前端/调用方传入。
    default_prompt: typeof body?.default_prompt === 'string' ? body.default_prompt.slice(0, 1000) : '',
    tags: Array.isArray(body?.tags)
      ? body.tags.filter((t: any) => typeof t === 'string').map((t: string) => t.slice(0, 30)).slice(0, 10)
      : typeof body?.tags === 'string' && body.tags
        ? body.tags.split(',').map((t: string) => t.trim()).filter(Boolean).slice(0, 10)
        : [],
    source: 'uploaded',
    username: session.username,
    created_at: now,
    updated_at: now,
  };
  try {
    const r = await (await studioAssetsColl()).insertOne(doc as any);
    return NextResponse.json({ ok: true, asset: { ...doc, _id: String((r as any).insertedId) } });
  } catch {
    return NextResponse.json({ ok: true, asset: { ...doc, _id: `local_${now.getTime()}` }, url });
  }
}
