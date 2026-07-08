// 反向验证(red→green)· F2 IDOR — clone 产物 owner 隔离。
// 旧代码:run/clip/genstatus 只按路径取产物,无 owner 校验 → 任意登录用户凭他人 video 路径
//         读他人成片 + genstatus 用攻击者 username persist 他人成果(归属劫持)。
// 新代码:ingest 写盘纳入 <root>/clone/<owner>/ 命名空间;isVideoOwnedBy 校验路径含调用者 owner 段。
import { describe, it, expect, beforeAll } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import { ownerSlug, isVideoOwnedBy } from '@/lib/studio/clone-skill';

const ROOT = path.join(os.tmpdir(), 'clone-owner-test-root');
const alicePath = path.join(ROOT, 'clone', 'alice', '1717000000_hook.mp4');
const bobPath = path.join(ROOT, 'clone', 'bob', '1717000001_hook.mp4');

beforeAll(() => {
  // 把允许根固定到测试目录,resolveSafeVideo 据此判合法(否则默认 = monorepo 根 + tmpdir)。
  process.env.CLONE_MEDIA_ROOTS = ROOT;
});

describe('ownerSlug — 清洗为安全目录名', () => {
  it('小写化 + 非法字符替换', () => {
    expect(ownerSlug('Alice')).toBe('alice');
    expect(ownerSlug('a/../b')).toBe('a____b'); // / . . / → 4 个非法字符各替换
    expect(ownerSlug('  ')).toBe('__'); // 空格被替换,非空
  });
  it('空 username → 兜底 "_"(绝不产出空段)', () => {
    expect(ownerSlug('')).toBe('_');
    expect(ownerSlug(undefined as any)).toBe('_');
  });
});

describe('isVideoOwnedBy — F2 owner 隔离', () => {
  it('攻击者读他人 owner 命名空间下的产物 → 拒(旧代码会放行)', () => {
    expect(isVideoOwnedBy(alicePath, 'bob', false)).toBe(false);
  });
  it('owner 读自己命名空间下的产物 → 放行', () => {
    expect(isVideoOwnedBy(alicePath, 'alice', false)).toBe(true);
    expect(isVideoOwnedBy(bobPath, 'bob', false)).toBe(true);
  });
  it('admin 豁免 → 任意产物放行', () => {
    expect(isVideoOwnedBy(alicePath, 'bob', true)).toBe(true);
  });
  it('username 大小写不一致仍归属正确(login 已 toLowerCase)', () => {
    expect(isVideoOwnedBy(alicePath, 'ALICE', false)).toBe(true);
  });
  it('非 admin 遇 URL / 路径穿越(resolveSafeVideo 拒)→ false', () => {
    // 注:admin 走 owner 豁免直接 true;路径合法性由各路由的 resolveSafeVideo 独立把关,不在本 gate。
    expect(isVideoOwnedBy('https://evil.com/x.mp4', 'alice', false)).toBe(false);
    expect(isVideoOwnedBy('/etc/passwd', 'alice', false)).toBe(false);
  });
  it('不在 clone 命名空间(直接放允许根下)→ 非 admin 拒', () => {
    expect(isVideoOwnedBy(path.join(ROOT, 'rogue.mp4'), 'alice', false)).toBe(false);
  });
});
