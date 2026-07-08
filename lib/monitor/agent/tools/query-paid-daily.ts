// Tool: query_paid_daily
//
// LLM-facing wrapper around kv_monitor_paiddaily reads. Enforces:
//   - field whitelist (LLM can't request arbitrary fields)
//   - date-range validation (no full-collection scans)
//   - row cap (default 1000)
//   - server-side timeout (default 5s) via maxTimeMS
//   - optional in-memory group_by aggregation (Mongo 3.4 — we do it app-side)
//
// Why this shape: keep the LLM's mental model simple. ONE tool that returns
// either raw daily rows or grouped sums — not five overlapping query tools.

import { paidDailyColl, type PaidDailyDoc } from '@/lib/monitor/mongo';
import { withMongoRetry } from '@/lib/mongo';
import type { ToolDef, ToolRunResult } from '../types';

const ALLOWED_FIELDS = [
  'date', 'app', 'network',
  'impressions', 'clicks', 'installs', 'activates',
  'spend', 'spend_after_rebate',
  'cpm', 'cpi', 'cpa', 'effective_cpa',
] as const;
type Field = typeof ALLOWED_FIELDS[number];

const NUMERIC_FIELDS: Field[] = [
  'impressions', 'clicks', 'installs', 'activates',
  'spend', 'spend_after_rebate',
];

const PLATFORM_MAP: Record<string, (n: string) => boolean> = {
  meta: (n) => /facebook|meta|instagram/i.test(n),
  google: (n) => /google|adwords|youtube/i.test(n),
  tiktok: (n) => /tiktok/i.test(n),
  apple: (n) => /apple/i.test(n),
};

type Input = {
  date_from: string; // YYYY-MM-DD
  date_to: string;   // YYYY-MM-DD (inclusive)
  app?: 'newsbreak' | 'lite';
  platform?: 'meta' | 'google' | 'tiktok' | 'apple';
  networks?: string[]; // exact match against doc.network (case-insensitive)
  group_by?: 'date' | 'network' | 'platform' | 'app';
  fields?: Field[]; // when group_by absent, returned raw row fields
  // when group_by present, all NUMERIC_FIELDS are summed
};

function isYmd(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function classifyPlatform(network: string): 'meta' | 'google' | 'tiktok' | 'apple' | 'other' {
  for (const [k, fn] of Object.entries(PLATFORM_MAP)) {
    if (fn(network)) return k as any;
  }
  return 'other';
}

async function run(input: Input, ctx: { rowLimit: number; timeoutMs: number }): Promise<ToolRunResult> {
  // ---- validation ----
  if (!isYmd(input.date_from) || !isYmd(input.date_to)) {
    return { ok: false, payload: null, error: 'date_from / date_to must be YYYY-MM-DD' };
  }
  if (input.date_from > input.date_to) {
    return { ok: false, payload: null, error: 'date_from must be <= date_to' };
  }
  // sanity: cap range at 90 days to prevent runaway queries
  const daysSpan = (new Date(input.date_to).getTime() - new Date(input.date_from).getTime()) / 86_400_000;
  if (daysSpan > 90) {
    return { ok: false, payload: null, error: 'date range exceeds 90 days; narrow the range' };
  }

  // ---- build mongo filter (kept minimal — Mongo 3.4 friendly, no $in for platform) ----
  const filter: Record<string, unknown> = {
    date: { $gte: input.date_from, $lte: input.date_to },
  };
  if (input.app) filter.app = input.app;

  // ---- fetch ----
  const coll = await paidDailyColl();
  const rows: PaidDailyDoc[] = await withMongoRetry(async () =>
    await (coll
      .find(filter as any)
      .limit(ctx.rowLimit + 1) as any) // mongodb@3.7 types missing .maxTimeMS
      .maxTimeMS(ctx.timeoutMs)
      .toArray()
  );

  // ---- app-side filtering (platform / networks) ----
  let filtered = rows;
  if (input.platform) {
    filtered = filtered.filter(r => classifyPlatform(r.network) === input.platform);
  }
  if (input.networks && input.networks.length > 0) {
    const want = new Set(input.networks.map(s => s.toLowerCase()));
    filtered = filtered.filter(r => want.has((r.network || '').toLowerCase()));
  }

  const truncated = rows.length > ctx.rowLimit;
  if (truncated) filtered = filtered.slice(0, ctx.rowLimit);

  // ---- shape output ----
  if (input.group_by) {
    const groups = new Map<string, Record<string, number>>();
    for (const r of filtered) {
      const key =
        input.group_by === 'date' ? r.date :
        input.group_by === 'network' ? r.network :
        input.group_by === 'platform' ? classifyPlatform(r.network) :
        r.app;
      const acc = groups.get(key) ?? Object.fromEntries(NUMERIC_FIELDS.map(f => [f, 0]));
      for (const f of NUMERIC_FIELDS) acc[f] += Number((r as any)[f]) || 0;
      groups.set(key, acc);
    }
    const out = Array.from(groups.entries()).map(([key, agg]) => ({
      [input.group_by!]: key,
      ...agg,
      // derived: cpi (spend/installs), cpa (spend/activates)
      cpi: agg.installs > 0 ? agg.spend / agg.installs : null,
      cpa_activates: agg.activates > 0 ? agg.spend / agg.activates : null,
    }));
    // sort by spend desc for readability
    out.sort((a: any, b: any) => (b.spend || 0) - (a.spend || 0));
    return {
      ok: true,
      payload: { mode: 'grouped', group_by: input.group_by, rows: out },
      rows_returned: out.length,
      truncated,
      note: truncated ? `Source data truncated at ${ctx.rowLimit} rows; aggregates may be incomplete. Narrow the date range or add filters.` : undefined,
    };
  }

  // raw mode — project only requested fields (default: all)
  const proj = input.fields && input.fields.length > 0 ? input.fields : ALLOWED_FIELDS;
  const out = filtered.map(r => {
    const o: Record<string, unknown> = {};
    for (const f of proj) o[f] = (r as any)[f] ?? null;
    return o;
  });
  return {
    ok: true,
    payload: { mode: 'raw', rows: out },
    rows_returned: out.length,
    truncated,
    note: truncated ? `Truncated at ${ctx.rowLimit} rows. Use group_by or narrow date range.` : undefined,
  };
}

export const queryPaidDaily: ToolDef = {
  name: 'query_paid_daily',
  description: '查询 kv_monitor_paiddaily 集合(每日跨平台投放数据)。支持按日期范围/app/平台/network 过滤,可选 group_by 聚合(date/network/platform/app)。返回 spend/installs/activates 等指标。日期格式 YYYY-MM-DD。',
  input_schema: {
    type: 'object',
    properties: {
      date_from: { type: 'string', description: 'YYYY-MM-DD, inclusive' },
      date_to: { type: 'string', description: 'YYYY-MM-DD, inclusive (max 90 days from date_from)' },
      app: { type: 'string', enum: ['newsbreak', 'lite'], description: '可选,过滤特定 app' },
      platform: { type: 'string', enum: ['meta', 'google', 'tiktok', 'apple'], description: '可选,按平台分类过滤' },
      networks: { type: 'array', items: { type: 'string' }, description: '可选,精确 network 名称数组(case-insensitive)' },
      group_by: { type: 'string', enum: ['date', 'network', 'platform', 'app'], description: '可选,启用聚合时按此维度 group。聚合时数值字段会被 sum,并附 cpi/cpa_activates 推导' },
      fields: { type: 'array', items: { type: 'string', enum: ALLOWED_FIELDS as unknown as string[] }, description: '可选,raw 模式下只返回这些字段(默认全部)' },
    },
    required: ['date_from', 'date_to'],
  },
  run: (input, ctx) => run(input as Input, ctx),
};
