// gateway createVideoTask · D 多人锁脸:asset_id/asset_ids → content 的 asset://<id>,
// 不进 metadata 顶层(老错误形态)。mock 全局 fetch,捕获 body,不出网。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createVideoTask } from '@/lib/studio/gateway';

function mockFetchCapture(): () => any {
  let body: any;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
    body = JSON.parse(init.body);
    return { ok: true, status: 200, text: async () => JSON.stringify({ task_id: 't', id: 't', status: 'queued' }) } as any;
  }));
  return () => body;
}

describe('createVideoTask · asset:// 多人锁脸(D)', () => {
  beforeEach(() => { process.env.ICLOUDSKY_API_KEY = 'test-key'; });

  it('asset_ids 多个 → 各自 asset://<id> 进 content(role reference_image)', async () => {
    const getBody = mockFetchCapture();
    await createVideoTask({ model: 'm', prompt: 'p', content: [{ type: 'text', text: 'p' }], asset_ids: ['a-1', 'a-2'] });
    const imgs = getBody().metadata.content.filter((c: any) => c.type === 'image_url');
    expect(imgs.map((i: any) => i.image_url.url)).toEqual(['asset://a-1', 'asset://a-2']);  // 多人各一条
    expect(imgs.every((i: any) => i.role === 'reference_image')).toBe(true);
  });

  it('asset 绝不进 metadata 顶层(修正老错误形态)', async () => {
    const getBody = mockFetchCapture();
    await createVideoTask({ model: 'm', prompt: 'p', content: [{ type: 'text', text: 'p' }], asset_id: 'a-1' });
    const meta = getBody().metadata;
    expect(meta.asset_id).toBeUndefined();   // 不再 metadata.asset_id
    expect(meta.asset_ids).toBeUndefined();
    expect(meta.content.some((c: any) => c.image_url?.url === 'asset://a-1')).toBe(true);  // 改走 content
  });

  it('asset_id 单 + asset_ids 多 → 合并去重', async () => {
    const getBody = mockFetchCapture();
    await createVideoTask({ model: 'm', prompt: 'p', content: [{ type: 'text', text: 'p' }], asset_id: 'a-1', asset_ids: ['a-1', 'a-2'] });
    const urls = getBody().metadata.content.filter((c: any) => c.type === 'image_url').map((i: any) => i.image_url.url);
    expect(urls).toEqual(['asset://a-1', 'asset://a-2']);  // a-1 去重
  });

  it('无 asset → content 原样(不注入 asset://)', async () => {
    const getBody = mockFetchCapture();
    await createVideoTask({ model: 'm', prompt: 'p', content: [{ type: 'text', text: 'p' }] });
    expect(getBody().metadata.content.some((c: any) => String(c.image_url?.url || '').startsWith('asset://'))).toBe(false);
  });
});
