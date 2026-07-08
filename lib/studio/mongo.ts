// kv_scripts 集合 helper — 剧本工作台产出的剧本持久化.
// 遵守项目铁律:集合名必须 kv_ 前缀(mongo.ts 同款守卫).

import type { Collection } from 'mongodb';
import { getMongo } from '@/lib/mongo';
import type { ScriptDoc } from './types';
import type { DiscoverDoc } from './discover-types';

export async function scriptsCollection(): Promise<Collection<ScriptDoc>> {
  const c = await getMongo();
  const dbName = process.env.MONGODB_DB || 'trending_ads';
  const collName = 'kv_scripts';
  if (!collName.startsWith('kv_')) {
    throw new Error(`SAFETY: collection name must start with "kv_", got: ${collName}`);
  }
  const coll = c.db(dbName).collection<ScriptDoc>(collName);
  // 索引:按用户 + 时间倒序拉剧本库;失败不阻塞(mongo 3.4 容忍).
  await coll.createIndex({ created_by: 1, created_at: -1 } as any).catch(() => {});
  return coll;
}

// 爆款发现候选池(kv_studio_discover)—— 守 kv_ 前缀铁律.
export async function discoverCollection(): Promise<Collection<DiscoverDoc>> {
  const c = await getMongo();
  const dbName = process.env.MONGODB_DB || 'trending_ads';
  const collName = 'kv_studio_discover';
  if (!collName.startsWith('kv_')) {
    throw new Error(`SAFETY: collection name must start with "kv_", got: ${collName}`);
  }
  const coll = c.db(dbName).collection<DiscoverDoc>(collName);
  // 查询索引 + external_id 去重;失败不阻塞.
  await coll.createIndex({ source: 1, app: 1, topic: 1 } as any).catch(() => {});
  await coll.createIndex({ external_id: 1 } as any, { sparse: true } as any).catch(() => {});
  return coll;
}
