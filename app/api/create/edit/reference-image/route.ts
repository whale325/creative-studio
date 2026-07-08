import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { canVideo } from '@/lib/studio/perms';
import { planReferenceImageStyle } from '@/lib/studio/reference-image-style';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 90;

function cleanAttachments(items: any[]) {
  return items
    .map((a) => ({
      id: typeof a?.id === 'string' ? a.id.slice(0, 120) : undefined,
      url: typeof a?.url === 'string' ? a.url : '',
      label: typeof a?.label === 'string' ? a.label.slice(0, 120) : undefined,
      type: typeof a?.type === 'string' ? a.type : 'video',
      role: typeof a?.role === 'string' ? a.role.slice(0, 40) : undefined,
    }))
    .filter((a) => a.url)
    .slice(0, 12);
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;
  if (!canVideo(session)) return NextResponse.json({ error: '无后期剪辑权限' }, { status: 403 });
  const rl = check(`studio-ref-image:${session.username}`, 20, 5 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: '参考图片识别请求过于频繁，稍后再试' }, { status: 429 });

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const reference = body?.reference && typeof body.reference === 'object' ? body.reference : null;
  const referenceUrl = typeof body?.reference_image_url === 'string'
    ? body.reference_image_url
    : typeof reference?.url === 'string' ? reference.url : '';
  const source = typeof body?.source_video_url === 'string' ? body.source_video_url : '';
  if (!source) return NextResponse.json({ error: '请先上传主素材视频' }, { status: 400 });
  if (!referenceUrl) return NextResponse.json({ error: '请先上传参考图片' }, { status: 400 });
  if (reference?.kind && reference.kind !== 'image') {
    return NextResponse.json({ error: '请在视频中截图参考帧后上传图片' }, { status: 400 });
  }
  const selected = Array.isArray(body?.selected_action_ids) ? body.selected_action_ids : [];
  if (!selected.length) return NextResponse.json({ error: '请至少勾选一个要识别的能力' }, { status: 400 });

  try {
    const r = await planReferenceImageStyle({
      reference_image_url: referenceUrl,
      reference_label: typeof reference?.label === 'string' ? reference.label.slice(0, 120) : undefined,
      source_video_url: source,
      selected_action_ids: selected,
      prompt: typeof body?.prompt === 'string' ? body.prompt.slice(0, 1000) : '',
      attachments: cleanAttachments(Array.isArray(body?.attachments) ? body.attachments : []),
    });
    return NextResponse.json({
      ok: true,
      reply: r.reply,
      plan: {
        kind: 'edit',
        source_id: typeof body?.source_id === 'string' ? body.source_id : undefined,
        steps: r.steps,
        reference_image_style: r.style,
      },
    });
  } catch (e: any) {
    return NextResponse.json({ error: `参考图片识别失败：${String(e?.message || e).slice(0, 300)}` }, { status: 502 });
  }
}
