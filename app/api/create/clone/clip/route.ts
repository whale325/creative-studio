// GET /api/create/clone/clip?video=<path>&name=unit_XX.mp4 — 流式服务真生成的 clip / 首帧。
// 安全:video 过 resolveSafeVideo(限允许根);name 严格白名单 ^(unit|shot)_\d+(_frame)?\.(mp4|jpg)$
//   → 只能取 <run>/generated/ 下的生成产物,杜绝路径穿越读任意文件。任意登录用户。
import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getSession } from '@/lib/auth';
import { resolveSafeVideo, genDirFor, isVideoOwnedBy } from '@/lib/studio/clone-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NAME_RE = /^(unit|shot)_\d{1,3}(_frame)?\.(mp4|jpg)$/;

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const video = req.nextUrl.searchParams.get('video') || '';
  const name = req.nextUrl.searchParams.get('name') || '';
  if (!video) return NextResponse.json({ error: '缺 video' }, { status: 400 });
  if (!NAME_RE.test(name)) return NextResponse.json({ error: '非法 name' }, { status: 400 });

  const safe = resolveSafeVideo(video);
  if (!safe) return NextResponse.json({ error: 'video 路径不合法' }, { status: 400 });
  // owner 隔离(F2 IDOR):非 admin 只能取自己 owner 命名空间下的 clip / 首帧。
  if (!isVideoOwnedBy(video, session.username, session.role === 'admin')) {
    return NextResponse.json({ error: '无权访问该 clip' }, { status: 403 });
  }

  try {
    const buf = await readFile(path.join(genDirFor(safe), name));
    const type = name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
    return new Response(buf, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
}
