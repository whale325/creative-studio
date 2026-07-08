// lib/mongo.ts — slim connection layer (shared schema with agentic_asset).
// NB internal mongo is MongoDB 3.4 (wire v4) → mongodb driver v3.x.
// Patch url.parse to tolerate multi-host replica-set URIs.

import url from 'url';
const _origParse: any = url.parse;
(url as any).parse = function (this: any, input: any, ...rest: any[]) {
  if (typeof input === 'string' && input.startsWith('mongodb://') && input.includes(',')) {
    const simplified = input.replace(/(mongodb:\/\/)([^/?]+)/, (_m: string, p: string, hosts: string) => p + hosts.split(',')[0]);
    return _origParse.apply(this, [simplified, ...rest]);
  }
  return _origParse.apply(this, [input, ...rest]);
};

import { MongoClient } from 'mongodb';

let client: MongoClient | null = null;
let clientPromise: Promise<MongoClient> | null = null;
let lastProbeAt = 0;
const PROBE_INTERVAL_MS = 60_000;

function uri(): string {
  const u = process.env.PG_SECRETS_MONGO_URI;
  if (!u) throw new Error('PG_SECRETS_MONGO_URI not configured');
  return u;
}

async function connectFresh(): Promise<MongoClient> {
  const c = new MongoClient(uri(), {
    useUnifiedTopology: true,
    poolSize: 5,
    serverSelectionTimeoutMS: 5000,
  } as any);
  await c.connect();
  return c;
}

export async function getMongo(): Promise<MongoClient> {
  if (client) {
    const now = Date.now();
    if (now - lastProbeAt < PROBE_INTERVAL_MS) return client;
    try {
      await client.db('admin').command({ ping: 1 });
      lastProbeAt = now;
      return client;
    } catch {
      try { await client.close(true); } catch { /* swallow */ }
      client = null;
      clientPromise = null;
      lastProbeAt = 0;
    }
  }
  if (!clientPromise) {
    clientPromise = connectFresh().then((c) => { client = c; lastProbeAt = Date.now(); return c; });
  }
  try {
    return await clientPromise;
  } catch (e) {
    clientPromise = null;
    throw e;
  }
}

export async function resetMongoClient(): Promise<void> {
  try { if (client) await client.close(true); } catch { /* swallow */ }
  client = null;
  clientPromise = null;
  lastProbeAt = 0;
}

function isTopologyError(e: any): boolean {
  return e && typeof e.message === 'string' && /Topology is closed|server selection|MongoNetworkError/i.test(e.message);
}

export async function withMongoRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e: any) {
    if (!isTopologyError(e)) throw e;
    await resetMongoClient();
    return await fn();
  }
}
