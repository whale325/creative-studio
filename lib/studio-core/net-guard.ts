import dns from 'node:dns/promises';
import net from 'node:net';

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((n, part) => ((n << 8) + Number(part)) >>> 0, 0);
}

function inCidr(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

export function isPrivateIP(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    return [
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16],
      ['224.0.0.0', 4], ['240.0.0.0', 4],
    ].some(([base, bits]) => inCidr(ip, base as string, bits as number));
  }
  if (v === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIP(mapped[1]) : false;
  }
  return true;
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('invalid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http/https URLs are allowed');

  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isPrivateIP(host)) throw new Error('internal URL is not allowed');
    return u;
  }

  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (records.some((r) => isPrivateIP(r.address))) throw new Error('internal URL is not allowed');
  return u;
}

export async function safeFetch(
  input: string | URL,
  init?: RequestInit,
  _opts?: { timeoutMs?: number; allowedContentTypes?: string[]; maxBytes?: number },
): Promise<Response> {
  const first = await assertPublicUrl(String(input));
  const res = await fetch(first, { ...init, redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get('location');
    if (!loc) return res;
    const next = new URL(loc, first);
    await assertPublicUrl(String(next));
    return fetch(next, { ...init, redirect: 'error' });
  }
  return res;
}
