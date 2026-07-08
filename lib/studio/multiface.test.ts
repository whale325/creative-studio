// multiface.test.ts — 视频创作台多真人无脑绑定:编号必须对齐后端 content image_url 顺序。
import { describe, it, expect } from 'vitest';
import { withMultiFaceBinding, type RefLike } from './multiface';

const person = (id: string, label: string): RefLike => ({ type: 'image', url: `https://s3/${id}.png`, realperson_id: id, label });
const plain = (n: string): RefLike => ({ type: 'image', url: `https://s3/${n}.png` });

describe('withMultiFaceBinding · 多真人无脑锁脸', () => {
  it('≥2 真人(纯) → 按顺序注入 图片1=/图片2=', () => {
    const out = withMultiFaceBinding('两人并肩走在街头', [person('a', '@张三'), person('b', '@李四')], 'mm');
    expect(out).toContain('图片1=@张三');
    expect(out).toContain('图片2=@李四');
    expect(out).toContain('两人并肩走在街头');   // 保留原 prompt
  });

  it('混非真人图 → 真人编号顺延(对齐后端:非真人在前,真人在后)', () => {
    // content 顺序 = [plain(场景), personA, personB] → 真人是图片2、图片3
    const out = withMultiFaceBinding('场景里两人', [plain('scene'), person('a', '@张三'), person('b', '@李四')], 'mm');
    expect(out).toContain('图片2=@张三');
    expect(out).toContain('图片3=@李四');
    expect(out).not.toContain('图片1=');          // 图片1 是非真人场景图,不绑脸
  });

  it('交错顺序(真人在非真人前)→ 编号仍按「非真人在前」重排,不跟 refs 原序', () => {
    // refs 原序 = [personA, 场景图, personB];但后端 content = [场景图, personA, personB]。
    // 所以 personA=图片2、personB=图片3(若错按 refs 原序则 personA=图片1,绑错脸)。
    const out = withMultiFaceBinding('两人在场景里', [person('a', '@张三'), plain('scene'), person('b', '@李四')], 'mm');
    expect(out).toContain('图片2=@张三');   // personA 重排后是图片2(场景图占图片1)
    expect(out).toContain('图片3=@李四');
    expect(out).not.toContain('图片1=@');    // 图片1 是场景图,不绑脸
  });

  it('单真人 → 不注入(单 asset 自动锁,无需编号)', () => {
    const out = withMultiFaceBinding('一个人说话', [person('a', '@张三')], 'mm');
    expect(out).toBe('一个人说话');
  });

  it('用户已手写「图片N」→ 尊重,不覆盖', () => {
    const t = '图片1的女生和图片2的男生';
    expect(withMultiFaceBinding(t, [person('a', '@张三'), person('b', '@李四')], 'mm')).toBe(t);
  });

  it('非 mm 模式 → 原样返回', () => {
    expect(withMultiFaceBinding('x', [person('a', '@张三'), person('b', '@李四')], 'i2v')).toBe('x');
  });

  it('真人无 label → 降级「该角色」(不崩)', () => {
    const out = withMultiFaceBinding('两人', [person('a', ''), person('b', '')].map((r) => ({ ...r, label: undefined })), 'mm');
    expect(out).toContain('图片1=该角色');
    expect(out).toContain('图片2=该角色');
  });
});
