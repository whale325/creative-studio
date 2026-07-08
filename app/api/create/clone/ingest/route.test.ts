// ingest 路由测:鉴权(全员可用,仅未登录 401)+ b64 真写盘(产物必过 resolveSafeVideo)+ 越界 path 拒。
// 反向验证:旧路由对越界 path 返回 ok:true 且无 b64 分支 → 这些断言对旧实现 FAIL,对新实现绿。
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

vi.mock('@/lib/auth', () => ({ getSession: vi.fn() }));
import { getSession } from '@/lib/auth';
import { NextRequest } from 'next/server';
import { POST } from './route';

const ROOT = path.join(os.tmpdir(), `clone-ingest-test-${process.pid}`);
const setSession = (v: unknown) => (getSession as unknown as { mockResolvedValue: (x: unknown) => void }).mockResolvedValue(v);
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/create/clone/ingest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => { vi.clearAllMocks(); process.env.CLONE_MEDIA_ROOTS = ROOT; });
afterAll(() => { try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ } });

describe('POST /api/create/clone/ingest · 鉴权', () => {
  it('无 session → 401', async () => {
    setSession(null);
    expect((await POST(post({ path: '/x' }))).status).toBe(401);
  });
  it('登录普通用户 → 放行(全员可用,不再 admin gate)', async () => {
    setSession({ username: 'u', role: 'user' });
    const r = await POST(post({ b64: Buffer.from('hi').toString('base64'), name: 'c.mp4' }));
    expect(r.status).toBe(200);
    expect((await r.json()).ok).toBe(true);
  });
});

describe('POST /api/create/clone/ingest · admin', () => {
  beforeEach(() => setSession({ username: 'admin', role: 'admin' }));

  it('b64 上传 → 写盘 + 返回 resolveSafeVideo 合法路径', async () => {
    const r = await POST(post({ b64: Buffer.from('hello-mp4').toString('base64'), name: 'My Clip!.mp4' }));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.ok).toBe(true);
    expect(typeof j.video).toBe('string');
    expect(j.video.startsWith(path.resolve(ROOT))).toBe(true);   // 在允许根内
    expect(fs.existsSync(j.video)).toBe(true);                    // 文件真落盘
    expect(path.basename(j.video)).toMatch(/^\d+_My_Clip_\.mp4$/); // ts 前缀 + 文件名消毒
    expect(fs.readFileSync(j.video, 'utf-8')).toBe('hello-mp4');
  });

  it('越界 path(/etc/passwd)→ ok:false 拒(不放行任意文件)', async () => {
    const r = await POST(post({ path: '/etc/passwd' }));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.ok).toBe(false);
    expect(j.video).toBeUndefined();
  });

  it('根内 path → ok:true 放行', async () => {
    const r = await POST(post({ path: path.join(ROOT, 'on-disk.mp4') }));
    const j = await r.json();
    expect(j.ok).toBe(true);
    expect(j.video).toBe(path.join(path.resolve(ROOT), 'on-disk.mp4'));
  });

  it('三入口都空 → 400', async () => {
    expect((await POST(post({}))).status).toBe(400);
  });
});
