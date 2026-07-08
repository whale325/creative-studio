import { NextResponse } from 'next/server';
import { COOKIE_KEY } from '@/lib/auth';

export const runtime = 'nodejs';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE_KEY);
  return res;
}
