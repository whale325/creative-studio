import crypto from 'node:crypto';

export function publicUrlForKey(key: string): string {
  const base = (process.env.S3_PUBLIC_BASE || '').replace(/\/+$/, '');
  if (base) return `${base}/${key.replace(/^\/+/, '')}`;
  const bucket = process.env.AWS_S3_BUCKET;
  const region = process.env.AWS_DEFAULT_REGION || 'us-east-2';
  if (!bucket) return `/uploads/${key.split('/').map(encodeURIComponent).join('/')}`;
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
}

export function makeObjectKey(filename: string, prefix = 'creative-studio'): string {
  const clean = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'asset.bin';
  return `${prefix}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${clean}`;
}

export async function putObject(_key: string, _body: Buffer, _contentType?: string): Promise<string> {
  throw new Error('S3 upload is not configured in this local build');
}

export function s3Configured(): boolean {
  return !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.AWS_S3_BUCKET);
}

export async function putS3(_body: Buffer, key: string, _contentType?: string): Promise<string> {
  if (!s3Configured()) throw new Error('S3 upload is not configured');
  return publicUrlForKey(key);
}
