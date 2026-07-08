import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';

// 外部全功能生成页：需用户名密码登录。无有效 session → 页面跳 /login，API 返 401。
// verify 内联 jose(Edge-safe)，不 import auth.ts(它引 next/headers，middleware 不可用)。
async function verify(token: string): Promise<boolean> {
  try {
    const secret = new TextEncoder().encode(process.env.JWT_SECRET || 'dev');
    const { payload } = await jwtVerify(token, secret);
    return !!payload.sub;
  } catch {
    return false;
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // 登录/登出接口 + 登录页放行；/api/internal/* 自带 secret-header 鉴权(cron 无 session)，放行
  if (pathname.startsWith('/api/login') || pathname.startsWith('/api/logout') || pathname === '/login'
      || pathname.startsWith('/api/internal/')) {
    return NextResponse.next();
  }
  const token = req.cookies.get('token')?.value;
  const ok = token ? await verify(token) : false;
  if (!ok) {
    if (pathname.startsWith('/api')) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
