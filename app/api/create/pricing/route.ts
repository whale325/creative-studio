// GET /api/create/pricing — 返回网关真实定价表(供前端按真实计费算成本)。
// 只回 ratio/price 等非敏感字段;key 不出后端。失败回 {models:{}},前端自动回退估算。

import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { fetchModelPricing } from '@/lib/studio/gateway';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// USD→CNY 汇率(env 可调)。icloudsky 计费按 USD,前端展示 ¥。
const USD_CNY = Number(process.env.STUDIO_USD_CNY ?? 7.2);

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const p = await fetchModelPricing();
    return NextResponse.json({
      models: p.models,
      usdPerQuota: p.usdPerQuota,
      groupRatio: p.groupRatio,
      usdToCny: USD_CNY,
    });
  } catch (e: any) {
    // 拉价失败不报错给用户:回空表,前端回退本地估算。
    return NextResponse.json({ models: {}, usdPerQuota: 1 / 500000, groupRatio: 1, usdToCny: USD_CNY, error: String(e?.message || e).slice(0, 200) });
  }
}
