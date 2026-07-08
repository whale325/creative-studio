// 外部生成页全局日预算护栏：防匿名用户刷爆 icloudsky token。
// 口径=当日全局生成任务数（跨所有匿名用户），mongo 实时 count，重启不丢。
// env STUDIO_GLOBAL_DAILY_CAP（默认 200 次/天）；≤0 或未配 = 不限。
import { genTasksColl } from '@/lib/studio/gen-mongo';

export async function checkGlobalBudget(): Promise<{ ok: boolean; used: number; cap: number }> {
  const cap = Number(process.env.STUDIO_GLOBAL_DAILY_CAP ?? 200);
  if (!Number.isFinite(cap) || cap <= 0) return { ok: true, used: 0, cap: 0 };
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const coll = await genTasksColl();
  const used = await coll.countDocuments({ created_at: { $gte: start } } as any);
  return { ok: used < cap, used, cap };
}
