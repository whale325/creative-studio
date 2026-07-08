// create-task.test.ts — 锁死 wenxuan 视频 InvalidParameter 根因的修复:
// i2v/first_last 必须有非空 url 的参考图,否则 icloudsky 400 "url field cannot be empty"。
// validateSpec 提前拦截 + buildVideoContent 不塞空 url。纯函数,无 mongo。

import { describe, it, expect } from 'vitest';
import { validateSpec, buildVideoContent, collectAssetIds } from '@/lib/studio/create-task';

function spec(over: any = {}): any {
  return { kind: 'video', mode: 'i2v', prompt: 'p', references: [], params: {}, ...over };
}
const emptyImg = { type: 'image', url: '', role: null, asset_id: null, realperson_id: null };
const goodImg = { type: 'image', url: 'https://s3/x.png', role: null, asset_id: null, realperson_id: null };

describe('validateSpec — 必须有图的视频模式', () => {
  it('i2v 无任何参考图 → 拒', () => {
    expect(validateSpec(spec({ mode: 'i2v', references: [] }))?.status).toBe(400);
  });
  it('i2v 参考图 url 为空(wenxuan 那种空图槽)→ 拒,清晰报错', () => {
    const e = validateSpec(spec({ mode: 'i2v', references: [emptyImg] }));
    expect(e?.status).toBe(400);
    expect(e?.error).toContain('参考图');
  });
  it('i2v 有有效 url 参考图 → 放行', () => {
    expect(validateSpec(spec({ mode: 'i2v', references: [goodImg] }))).toBeNull();
  });
  it('first_last 空图 → 拒', () => {
    expect(validateSpec(spec({ mode: 'first_last', references: [emptyImg] }))?.status).toBe(400);
  });
  it('t2v 无图 → 放行(文生视频不需要图)', () => {
    expect(validateSpec(spec({ mode: 't2v', references: [] }))).toBeNull();
  });
});

describe('buildVideoContent — 绝不塞空 url', () => {
  it('i2v 空 url → content 不含 image_url(只剩 text)', () => {
    const c = buildVideoContent('p', 'i2v', [emptyImg] as any);
    expect(c.some((x: any) => x.type === 'image_url')).toBe(false);
    expect(c[0]).toMatchObject({ type: 'text' });
  });
  it('i2v 有效 url → content 含正确 image_url', () => {
    const c = buildVideoContent('p', 'i2v', [goodImg] as any);
    const img = c.find((x: any) => x.type === 'image_url') as any;
    expect(img?.image_url?.url).toBe('https://s3/x.png');
  });
  it('mm 混入空 url 图 → 跳过空的,保留有 url 的', () => {
    const c = buildVideoContent('p', 'mm', [emptyImg, goodImg] as any);
    expect(c.filter((x: any) => x.type === 'image_url').length).toBe(1);
  });
});

describe('独立生成台多人锁脸 · buildVideoContent + collectAssetIds(D)', () => {
  const assetImg = (id: string) => ({ type: 'image', url: 'https://s3/x.png', asset_id: id });
  const plainImg = { type: 'image', url: 'https://s3/plain.png', asset_id: null };

  it('mm 真人 asset ref → 不放裸 url 进 content(交给 asset:// 锁脸)', () => {
    const c = buildVideoContent('p', 'mm', [assetImg('a-1')] as any);
    // 真人 asset 图被跳过(裸真人 url 会被隐私拒);content 只剩 text
    expect(c.filter((x: any) => x.type === 'image_url').length).toBe(0);
  });

  it('mm 非真人图仍走 reference_image 裸 url', () => {
    const c = buildVideoContent('p', 'mm', [plainImg] as any);
    expect(c.filter((x: any) => x.type === 'image_url' && x.role === 'reference_image').length).toBe(1);
  });

  it('collectAssetIds 收集多个真人 asset(去重)', () => {
    expect(collectAssetIds([assetImg('a-1'), assetImg('a-2'), assetImg('a-1'), plainImg] as any))
      .toEqual(['a-1', 'a-2']);  // 多人 + 去重,非真人不收
  });

  it('collectAssetIds 无真人 asset → 空', () => {
    expect(collectAssetIds([plainImg] as any)).toEqual([]);
  });
});
