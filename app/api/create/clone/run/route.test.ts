// 路由测:动真格 —— 未登录 401;无 video 参数 400;有 video 但无真拆解产物 404。绝不回退 fixture。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';

vi.mock('@/lib/auth', () => ({ getSession: vi.fn() }));
import { getSession } from '@/lib/auth';
import { NextRequest } from 'next/server';
import { GET } from './route';

const setSession = (v: unknown) => (getSession as unknown as { mockResolvedValue: (x: unknown) => void }).mockResolvedValue(v);
const req = (qs = '') => new NextRequest(`http://localhost/api/create/clone/run${qs}`);

describe('GET /api/create/clone/run · 动真格(无 fixture 回退)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('无 session → 401', async () => {
    setSession(null);
    expect((await GET(req())).status).toBe(401);
  });

  it('登录用户 + 无 video 参数 → 400(必须先投喂)', async () => {
    setSession({ username: 'aaa', role: 'user' });
    const r = await GET(req());
    expect(r.status).toBe(400);
    expect((await r.json()).ok).toBe(false);
  });

  it('登录用户 + 自己 owner 命名空间下的 video 但无真拆解产物 → 404(诚实报错,不造假蓝图)', async () => {
    setSession({ username: 'aaa', role: 'user' });
    // F2 owner 隔离:video 须在调用者 owner 命名空间(clone/<owner>/)下才过 isVideoOwnedBy;
    // os.tmpdir() 在 resolveSafeVideo 允许根内,但该路径下无 .vsb/blueprint.json → readRunBundle ok:false
    const video = path.join(os.tmpdir(), 'clone', 'aaa', `no-such-clone-${process.pid}.mp4`);
    const r = await GET(req(`?video=${encodeURIComponent(video)}`));
    expect(r.status).toBe(404);
    const j = await r.json();
    expect(j.ok).toBe(false);
    expect(j.run).toBeUndefined();   // 绝不返回 fixture
  });

  it('登录用户读他人 owner 命名空间下的 video → 403(F2 owner 隔离)', async () => {
    setSession({ username: 'attacker', role: 'user' });
    const victimVideo = path.join(os.tmpdir(), 'clone', 'victim', `x-${process.pid}.mp4`);
    const r = await GET(req(`?video=${encodeURIComponent(victimVideo)}`));
    expect(r.status).toBe(403);
  });
});
