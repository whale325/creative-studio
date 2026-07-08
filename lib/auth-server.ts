// lib/auth-server.ts — server-only authenticate() (node:crypto). Mirrors
// agentic_asset so the same APP_USERS/APP_ADMINS + mongo password overrides work.

import type { Role, Session } from '@/lib/auth';
import { hasOverride, verifyStoredPassword } from '@/lib/passwords';

function parseUsers(env: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!env) return out;
  for (const pair of env.split(',')) {
    const [u, p] = pair.split(':').map((x) => x.trim());
    if (u && p) out.set(u.toLowerCase(), p);
  }
  return out;
}

export function roleOf(username: string): Role | null {
  const u = username.toLowerCase();
  if (parseUsers(process.env.APP_ADMINS).has(u)) return 'admin';
  if (parseUsers(process.env.APP_USERS).has(u)) return 'user';
  return null;
}

export async function authenticate(username: string, password: string): Promise<Session | null> {
  const u = username.toLowerCase();
  const role = roleOf(u);
  if (!role) return null;
  try {
    if (await hasOverride(u)) {
      const ok = await verifyStoredPassword(u, password);
      return ok ? { username: u, role } : null;
    }
  } catch {
    // Local/dev can run without Mongo; fall back to env credentials.
  }
  const envPwd = parseUsers(process.env.APP_ADMINS).get(u) ?? parseUsers(process.env.APP_USERS).get(u);
  return envPwd != null && envPwd === password ? { username: u, role } : null;
}
