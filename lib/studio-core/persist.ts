import fs from 'node:fs/promises';
import path from 'node:path';
import { makeObjectKey, publicUrlForKey } from './s3';
import { assertPublicUrl } from './net-guard';

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads');

function cleanName(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'asset.bin';
}

async function persistLocal(buf: Buffer, filename: string): Promise<string> {
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const key = makeObjectKey(cleanName(filename), '').replace(/^\/+/, '');
  const rel = path.join('uploads', key);
  const abs = path.join(PUBLIC_DIR, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buf);
  return `/${rel.split(path.sep).map(encodeURIComponent).join('/')}`;
}

export async function persistFromBuffer(buf: Buffer, filename: string, _contentType = 'application/octet-stream'): Promise<string> {
  return persistLocal(buf, filename);
}

export async function persistFromB64(b64: string, filename: string, _contentType = 'application/octet-stream'): Promise<string> {
  const data = b64.includes(',') ? b64.split(',').pop() || '' : b64;
  return persistLocal(Buffer.from(data, 'base64'), filename);
}

export async function persistFromUrl(url: string, filename: string, contentType = 'application/octet-stream'): Promise<string> {
  await assertPublicUrl(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());

  void contentType;
  return persistLocal(buf, filename);
}
