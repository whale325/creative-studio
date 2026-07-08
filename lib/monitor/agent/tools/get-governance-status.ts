// Tool: get_governance_status
//
// Returns the latest sync status: when did paiddaily / google campaign sync
// last run, did it succeed, how many rows. No input.

import { syncStatusColl } from '@/lib/monitor/mongo';
import { withMongoRetry } from '@/lib/mongo';
import type { ToolDef, ToolRunResult } from '../types';

async function run(): Promise<ToolRunResult> {
  const coll = await syncStatusColl();
  const doc = await withMongoRetry(async () =>
    await coll.findOne({ name: 'monitor-metrics' } as any)
  );

  if (!doc) {
    return {
      ok: true,
      payload: { exists: false, message: '尚未运行过 monitor-metrics sync' },
      rows_returned: 0,
    };
  }

  const updated_at = doc.updated_at ? new Date(doc.updated_at) : null;
  const ageMs = updated_at ? Date.now() - updated_at.getTime() : null;
  const ageHours = ageMs != null ? ageMs / 3_600_000 : null;

  return {
    ok: true,
    payload: {
      exists: true,
      started_at: doc.started_at ?? null,
      finished_at: doc.finished_at ?? null,
      updated_at: updated_at ? updated_at.toISOString() : null,
      age_hours: ageHours != null ? Number(ageHours.toFixed(2)) : null,
      stale: ageHours != null && ageHours > 24, // >24h = warn
      paiddaily: doc.paiddaily ?? null,
      google: doc.google ?? null,
    },
    rows_returned: 1,
  };
}

export const getGovernanceStatus: ToolDef = {
  name: 'get_governance_status',
  description: '查询数据同步治理状态: 最近一次 monitor-metrics 同步的时间、成功状态、行数、错误信息。无参数。用于回答 "数据更新到什么时候了" / "为什么没数据" 这类问题。',
  input_schema: {
    type: 'object',
    properties: {},
  },
  run: () => run(),
};
