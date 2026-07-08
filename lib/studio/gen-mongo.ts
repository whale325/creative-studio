// lib/studio/gen-mongo.ts — collections for the studio (kv_ prefix 铁律).

import type { Collection } from 'mongodb';
import { getMongo } from '@/lib/mongo';
import type { GenTaskDoc, RealPersonDoc, StudioAssetDoc, CloneTaskDoc } from './gen-types';

function dbName(): string {
  return process.env.MONGODB_DB || 'trending_ads';
}
function guard(name: string): string {
  if (!name.startsWith('kv_')) throw new Error(`SAFETY: collection name must start with "kv_", got: ${name}`);
  return name;
}
const ensured = new Set<string>();

export async function genTasksColl(): Promise<Collection<GenTaskDoc>> {
  const c = await getMongo();
  const name = guard('kv_studio_gen_tasks');
  const coll = c.db(dbName()).collection<GenTaskDoc>(name);
  if (!ensured.has(name)) {
    ensured.add(name);
    await Promise.all([
      coll.createIndex({ username: 1, created_at: -1 } as any),
      coll.createIndex({ status: 1, updated_at: -1 } as any),
      coll.createIndex({ conversation_id: 1 } as any, { sparse: true } as any),
    ].map((p) => p.catch(() => undefined)));
  }
  return coll;
}

export async function realPersonColl(): Promise<Collection<RealPersonDoc>> {
  const c = await getMongo();
  const name = guard('kv_studio_realperson');
  const coll = c.db(dbName()).collection<RealPersonDoc>(name);
  if (!ensured.has(name)) {
    ensured.add(name);
    await Promise.all([
      coll.createIndex({ submitted_by: 1, created_at: -1 } as any),
      coll.createIndex({ status: 1 } as any),
    ].map((p) => p.catch(() => undefined)));
  }
  return coll;
}

// kv_studio_clone_tasks — 爆款克隆任务的异步持久层(对齐 kv_studio_gen_tasks 的契约)。
export async function cloneTasksColl(): Promise<Collection<CloneTaskDoc>> {
  const c = await getMongo();
  const name = guard('kv_studio_clone_tasks');
  const coll = c.db(dbName()).collection<CloneTaskDoc>(name);
  if (!ensured.has(name)) {
    ensured.add(name);
    await Promise.all([
      coll.createIndex({ username: 1, created_at: -1 } as any),
      coll.createIndex({ status: 1, updated_at: -1 } as any),
      coll.createIndex({ video: 1, created_at: -1 } as any),
    ].map((p) => p.catch(() => undefined)));
  }
  return coll;
}

// canary / monitoring results — each probe run appended here; status endpoint reads latest.
export async function canaryColl(): Promise<Collection<any>> {
  const c = await getMongo();
  const name = guard('kv_studio_canary');
  const coll = c.db(dbName()).collection(name);
  if (!ensured.has(name)) {
    ensured.add(name);
    await coll.createIndex({ ts: -1 } as any).catch(() => undefined);
  }
  return coll;
}

export async function studioAssetsColl(): Promise<Collection<StudioAssetDoc>> {
  const c = await getMongo();
  const name = guard('kv_studio_assets');
  const coll = c.db(dbName()).collection<StudioAssetDoc>(name);
  if (!ensured.has(name)) {
    ensured.add(name);
    await Promise.all([
      coll.createIndex({ username: 1, created_at: -1 } as any),
      coll.createIndex({ kind: 1, created_at: -1 } as any),
    ].map((p) => p.catch(() => undefined)));
  }
  return coll;
}
