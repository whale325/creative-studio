// loadCloneRun 测:动真格 —— 有 video + 后端 ok → 真 run;无 video / 后端非 ok / fetch 抛错 → null。
// 反向验证:旧实现会回退 FIXTURE 深拷贝,这些「→ null」断言对旧实现 FAIL,对新实现绿。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadCloneRun, FIXTURE_RUN } from './clone-fixture';

const realFetch = globalThis.fetch;
let lastUrl = '';

beforeEach(() => {
  lastUrl = '';
  globalThis.fetch = vi.fn(async (url: any) => {
    lastUrl = String(url);
    return { ok: true, json: async () => ({ ok: true, run: { ...FIXTURE_RUN, title: 'from-skill' } }) } as any;
  }) as any;
});
afterEach(() => { globalThis.fetch = realFetch; });

describe('loadCloneRun · 动真格', () => {
  it('带 video + 后端 ok → 返回真 run,URL 含 ?video=<encoded>', async () => {
    const v = '/tmp/clone media/x y.mp4';
    const run = await loadCloneRun(v);
    expect(lastUrl).toContain('?video=');
    expect(lastUrl).toContain(encodeURIComponent(v));
    expect(run?.title).toBe('from-skill');
  });

  it('不带 video → 直接 null,不发请求(没投喂就没真蓝图)', async () => {
    const run = await loadCloneRun();
    expect(run).toBeNull();
    expect(lastUrl).toBe('');
  });

  it('后端 ok:false → null(诚实空,不回退 fixture)', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ ok: false, error: '无产物' }) })) as any;
    expect(await loadCloneRun('/tmp/x.mp4')).toBeNull();
  });

  it('fetch 抛错 → null(不崩、不回退 fixture)', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); }) as any;
    expect(await loadCloneRun('/tmp/x.mp4')).toBeNull();
  });
});
