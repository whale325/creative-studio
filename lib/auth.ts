import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';

export type Role = 'user' | 'admin';
export type Session = { username: string; role: Role };

const COOKIE_NAME = 'token';
const ALG = 'HS256';
const SEVEN_DAYS = 60 * 60 * 24 * 7;

function getSecret(): Uint8Array {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET not configured');
  return new TextEncoder().encode(s);
}

// authenticate() lives in lib/auth-server.ts (needs node:crypto). Keep edge-safe.

export async function signSession(session: Session): Promise<string> {
  return await new SignJWT({ role: session.role })
    .setProtectedHeader({ alg: ALG })
    .setSubject(session.username)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getSecret());
}

export async function verifySession(token: string): Promise<Session | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret());
    if (!payload.sub || (payload.role !== 'user' && payload.role !== 'admin')) return null;
    return { username: payload.sub, role: payload.role };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  const token = cookies().get(COOKIE_NAME)?.value;
  if (!token) return null;
  return await verifySession(token);
}

export function cookieOptions() {
  const secureEnv = process.env.COOKIE_SECURE;
  const secure = secureEnv === '1' ? true : secureEnv === '0' ? false : process.env.NODE_ENV === 'production';
  return {
    name: COOKIE_NAME,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
    maxAge: SEVEN_DAYS,
  };
}

export const COOKIE_KEY = COOKIE_NAME;
