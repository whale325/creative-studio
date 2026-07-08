import { NextRequest, NextResponse } from 'next/server';
import { signSession, cookieOptions } from '@/lib/auth';
import { authenticate } from '@/lib/auth-server';
import { check, clientKey } from '@/lib/rate-limit';
import { csrfGuard } from '@/lib/csrf';

export const runtime = 'nodejs';

const FAIL_LOCK_CAPACITY = 5;
const FAIL_LOCK_WINDOW_MS = 15 * 60_000;

export async function POST(req: NextRequest) {
  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  const ip = clientKey(req);
  const body = await req.json().catch(() => null);
  if (!body?.username || !body?.password) {
    return NextResponse.json({ error: '请输入用户名和密码' }, { status: 400 });
  }
  const username = String(body.username).toLowerCase().slice(0, 64);

  const ipLimit = check(`login:ip:${ip}`, 10, 5 * 60_000);
  const userLimit = check(`login:user:${username}`, 10, 10 * 60_000);
  if (!ipLimit.allowed || !userLimit.allowed) {
    const retry = Math.max(ipLimit.retryAfterMs, userLimit.retryAfterMs);
    return NextResponse.json(
      { error: `登录尝试过多，请 ${Math.ceil(retry / 1000)}s 后重试` },
      { status: 429, headers: { 'Retry-After': String(Math.ceil(retry / 1000)) } },
    );
  }

  const session = await authenticate(String(body.username), String(body.password));
  if (!session) {
    const failCheck = check(`login:fail:${username}`, FAIL_LOCK_CAPACITY, FAIL_LOCK_WINDOW_MS);
    if (!failCheck.allowed) {
      return NextResponse.json(
        { error: `账号已锁定（错误次数过多）。请 ${Math.ceil(failCheck.retryAfterMs / 60_000)} 分钟后重试。` },
        { status: 423, headers: { 'Retry-After': String(Math.ceil(failCheck.retryAfterMs / 1000)) } },
      );
    }
    return NextResponse.json({ error: '用户名或密码错误' }, { status: 401 });
  }

  const token = await signSession(session);
  const res = NextResponse.json({ ok: true, username: session.username, role: session.role });
  res.cookies.set({ ...cookieOptions(), value: token });
  return res;
}
