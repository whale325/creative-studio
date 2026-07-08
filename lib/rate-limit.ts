// Lightweight in-memory token-bucket rate limiter (single Mac mini instance).

type Bucket = { tokens: number; updatedAt: number };
const buckets = new Map<string, Bucket>();

let lastSweep = 0;
function maybeSweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, b] of buckets) {
    if (now - b.updatedAt > 10 * 60_000) buckets.delete(k);
  }
}

export type RateLimitResult = { allowed: boolean; remaining: number; retryAfterMs: number };

export function check(key: string, capacity: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  maybeSweep(now);
  const refillPerMs = capacity / windowMs;
  const b = buckets.get(key);
  if (!b) {
    buckets.set(key, { tokens: capacity - 1, updatedAt: now });
    return { allowed: true, remaining: capacity - 1, retryAfterMs: 0 };
  }
  const elapsed = now - b.updatedAt;
  const tokens = Math.min(capacity, b.tokens + elapsed * refillPerMs);
  if (tokens >= 1) {
    b.tokens = tokens - 1;
    b.updatedAt = now;
    return { allowed: true, remaining: Math.floor(b.tokens), retryAfterMs: 0 };
  }
  const need = 1 - tokens;
  return { allowed: false, remaining: 0, retryAfterMs: Math.ceil(need / refillPerMs) };
}

export function clientKey(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  const xri = req.headers.get('x-real-ip');
  if (xri) return xri.trim();
  return 'unknown';
}
