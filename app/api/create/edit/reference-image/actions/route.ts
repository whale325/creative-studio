import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { canVideo } from '@/lib/studio/perms';
import { REFERENCE_IMAGE_ACTIONS } from '@/lib/studio/reference-image-style';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!canVideo(session)) return NextResponse.json({ error: '无后期剪辑权限' }, { status: 403 });
  return NextResponse.json({ ok: true, actions: REFERENCE_IMAGE_ACTIONS });
}
