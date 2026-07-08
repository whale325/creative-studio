// GET /api/create/discover/video?ref=<video_ref> — 流式服务发现候选视频(卡片首帧 + 播放)
// 安全:ref 必须过 resolveSafeVideo(限 CLONE_MEDIA_ROOTS 允许根)。登录即可。
// 支持 HTTP Range(206)→ <video> 可拖动播放;无 Range 返回全量(200)。

import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth';
import { resolveSafeVideo } from '@/lib/studio/clone-skill';
import { stat, open } from 'node:fs/promises';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return new Response('unauthorized', { status: 401 });

  const ref = req.nextUrl.searchParams.get('ref') || '';
  const safe = resolveSafeVideo(ref);
  if (!safe) return new Response('bad ref', { status: 400 });
  if (!/\.(mp4|mov|webm)$/i.test(safe)) return new Response('unsupported', { status: 400 });

  let size: number;
  try { size = (await stat(safe)).size; } catch { return new Response('not found', { status: 404 }); }

  const type = safe.endsWith('.webm') ? 'video/webm' : safe.endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
  const range = req.headers.get('range');

  // 无 Range:整段返回(<video preload=metadata> 也能显首帧)。
  if (!range) {
    const fh = await open(safe, 'r');
    const buf = (await fh.readFile()); await fh.close();
    return new Response(buf, { headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' } });
  }

  // Range:切片返回 206(播放/拖动)。
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
  if (isNaN(start) || start < 0) start = 0;
  if (isNaN(end) || end >= size) end = size - 1;
  if (start > end) return new Response('range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  const chunk = end - start + 1;
  const fh = await open(safe, 'r');
  const { buffer } = await fh.read(Buffer.alloc(chunk), 0, chunk, start); await fh.close();
  return new Response(buffer, {
    status: 206,
    headers: {
      'Content-Type': type,
      'Content-Length': String(chunk),
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
