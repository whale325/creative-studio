// Daily per-admin token quota. Reads cumulative usage from kv_monitor_chat_audit
// for today (UTC), compares to ASK_DAILY_TOKEN_CAP.
//
// Hot path: checked before every turn. We do a single small mongo query per
// turn — for an admin with 50 turns/day this is negligible. If it ever becomes
// a bottleneck, we can cache in-memory with TTL = 60s.

import { chatAuditColl } from '@/lib/monitor/mongo';
import { withMongoRetry } from '@/lib/mongo';

const DEFAULT_CAP = 200_000;

function todayUtcStart(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export type QuotaStatus = {
  used_tokens: number;
  cap_tokens: number;
  remaining: number;
  allowed: boolean;
};

export async function checkQuota(username: string): Promise<QuotaStatus> {
  const cap = Number(process.env.ASK_DAILY_TOKEN_CAP || DEFAULT_CAP);
  const coll = await chatAuditColl();
  const docs = await withMongoRetry(async () =>
    await coll
      .find({ username, created_at: { $gte: todayUtcStart() } } as any)
      .limit(10_000)
      .toArray()
  );
  const used = docs.reduce((s, d) => s + (Number(d.input_tokens) || 0) + (Number(d.output_tokens) || 0), 0);
  const remaining = Math.max(0, cap - used);
  return {
    used_tokens: used,
    cap_tokens: cap,
    remaining,
    allowed: used < cap,
  };
}
