// lib/passwords.ts — mongo-backed password override (shared schema with
// agentic_asset: collection kv_user_credentials in trending_ads).

import crypto from 'node:crypto';
import type { Collection } from 'mongodb';
import { getMongo } from '@/lib/mongo';

const ITERATIONS = 100_000;
const KEYLEN = 32;
const DIGEST = 'sha256';
const COLL_NAME = 'kv_user_credentials';

type CredDoc = {
  username: string;
  salt: string;
  password_hash: string;
  updated_at: Date;
  updated_by: string;
};

let _credIndexEnsured = false;
async function coll(): Promise<Collection<CredDoc>> {
  const c = await getMongo();
  const dbName = process.env.MONGODB_DB || 'trending_ads';
  const k = c.db(dbName).collection<CredDoc>(COLL_NAME);
  if (!_credIndexEnsured) {
    _credIndexEnsured = true;
    await k.createIndex({ username: 1 } as any, { unique: true } as any).catch(() => undefined);
  }
  return k;
}

function hashPassword(password: string, saltHex: string): string {
  const salt = Buffer.from(saltHex, 'hex');
  return crypto.pbkdf2Sync(password, salt, ITERATIONS, KEYLEN, DIGEST).toString('hex');
}

function timingSafeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export async function verifyStoredPassword(username: string, password: string): Promise<boolean> {
  const u = username.toLowerCase();
  const rec = await (await coll()).findOne({ username: u });
  if (!rec) return false;
  const candidate = hashPassword(password, rec.salt);
  return timingSafeEq(candidate, rec.password_hash);
}

export async function hasOverride(username: string): Promise<boolean> {
  const rec = await (await coll()).findOne({ username: username.toLowerCase() } as any);
  return !!rec;
}

export async function setPassword(username: string, newPassword: string, updatedBy: string): Promise<void> {
  if (newPassword.length < 4) throw new Error('密码至少 4 位');
  if (newPassword.length > 128) throw new Error('密码过长');
  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = hashPassword(newPassword, salt);
  const u = username.toLowerCase();
  await (await coll()).updateOne(
    { username: u },
    { $set: { username: u, salt, password_hash, updated_at: new Date(), updated_by: updatedBy } },
    { upsert: true },
  );
}
