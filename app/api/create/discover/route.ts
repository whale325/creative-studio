// GET /api/create/discover — 爆款发现候选池(内部源:winner/mylib/curated)
//   query: app, source, topic, sort(cpi|spend)
//   PipiAds 外部搜索走独立 POST /api/create/discover/search(耗 credit).
// 鉴权:登录即可。mongo 抖动 → 不裸 500,返回空数组 + degraded 标记(诚实空态)。

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { discoverCollection } from '@/lib/studio/mongo';
import { DISCOVER_APPS, type DiscoverApp } from '@/lib/studio/discover-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LIMIT = 60;

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const source = sp.get('source');            // 'library'(=winner+mylib) | 'curated' | 'pipiads'
  const app = sp.get('app') as DiscoverApp | null;
  const topic = sp.get('topic');

  // 外部源不走这里(避免误读空池当"暂无")。
  if (source === 'pipiads') {
    return NextResponse.json({ error: 'pipiads 源请用 /api/create/discover/search' }, { status: 400 });
  }

  const filter: Record<string, unknown> = {};
  // 「爆款素材库」= 自家赢家(winner)+ 自家爆款库(mylib)合并。
  if (source === 'curated') filter.source = 'curated';
  else if (source === 'library') filter.source = { $in: ['winner', 'mylib'] };
  else filter.source = { $in: ['winner', 'mylib', 'curated'] };
  if (app && (DISCOVER_APPS as readonly string[]).includes(app)) filter.app = app;
  if (topic && topic !== '全部') filter.topic = topic;

  // 复合「爆款度」排序(甜点/CPI + 跑量/spend 合并成一个):
  // 甜点(hot_signal)优先 → 跑量 spend 降序 → CPI 升序兜底。null 值自然沉底。
  const sortSpec: Record<string, 1 | -1> = { hot_signal: -1, spend: -1, cpi: 1 };

  try {
    const coll = await discoverCollection();
    const items = await coll.find(filter).sort(sortSpec as any).limit(LIMIT).toArray();
    return NextResponse.json({ ok: true, items, degraded: false });
  } catch (e: any) {
    // mongo 隧道抖动:诚实降级,不塞 mock。
    return NextResponse.json({ ok: true, items: [], degraded: true, error: String(e?.message || e) });
  }
}
