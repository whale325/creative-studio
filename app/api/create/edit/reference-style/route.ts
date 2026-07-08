import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { canVideo } from '@/lib/studio/perms';
import { planReferenceStyle } from '@/lib/studio/reference-style';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 90;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  if (!canVideo(session)) return NextResponse.json({ error: '无后期剪辑权限' }, { status: 403 });
  const rl = check(`studio-ref-style:${session.username}`, 12, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '参考仿剪请求过于频繁，稍后再试' }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const source = typeof body?.source_video_url === 'string' ? body.source_video_url : '';
  const reference = typeof body?.reference_video_url === 'string' ? body.reference_video_url : '';
  if (!source) return NextResponse.json({ error: '请先上传主素材视频' }, { status: 400 });
  if (!reference) return NextResponse.json({ error: '请先上传参考视频' }, { status: 400 });

  try {
    const r = await planReferenceStyle({
      source_video_url: source,
      reference_video_url: reference,
      prompt: typeof body?.prompt === 'string' ? body.prompt.slice(0, 1000) : '',
      attachments: Array.isArray(body?.attachments)
        ? body.attachments.map((a: any) => ({
          url: typeof a?.url === 'string' ? a.url : '',
          label: typeof a?.label === 'string' ? a.label.slice(0, 120) : '',
          type: typeof a?.type === 'string' ? a.type : 'video',
        })).filter((a: any) => a.url && a.label).slice(0, 12)
        : [],
    });
    return NextResponse.json({
      ok: true,
      reply: r.reply,
      plan: {
        kind: 'edit',
        source_id: typeof body?.source_id === 'string' ? body.source_id : undefined,
        steps: r.steps,
        reference_style: r.blueprint,
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: `参考仿剪规划失败：${String(e?.message || e).slice(0, 300)}` }, { status: 502 });
  }
}
