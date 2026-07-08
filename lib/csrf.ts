import { NextResponse } from 'next/server';

function allowedOrigins(): string[] {
  const env = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (env.length) return env;
  return [
    'https://studio.vibix.ai',
    'http://localhost:3001',
  ];
}

/** Origin-based CSRF guard. Returns null when OK; NextResponse(403) when blocked. */
export function csrfGuard(req: Request): NextResponse | null {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;

  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  if (!origin && !referer) return null;

  const selfHost = req.headers.get('host');
  const sameOrigin = (urlStr: string) => {
    try {
      const u = new URL(urlStr);
      return selfHost != null && u.host === selfHost;
    } catch { return false; }
  };
  if (origin && sameOrigin(origin)) return null;
  if (referer && sameOrigin(referer)) return null;

  const allow = allowedOrigins();
  const matches = (urlStr: string) => {
    try {
      const u = new URL(urlStr);
      return allow.includes(`${u.protocol}//${u.host}`);
    } catch { return false; }
  };
  if (origin && matches(origin)) return null;
  if (referer && matches(referer)) return null;

  return NextResponse.json({ error: 'forbidden: invalid origin' }, { status: 403 });
}
