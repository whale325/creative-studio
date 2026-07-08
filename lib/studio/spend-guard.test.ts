// 反向验证(red→green)· F3 成本闸缺口 — 共享 spendGuard。
// 旧代码:checkGlobalBudget + 限流只在单发 generate;batch / clone baseline / clone render(generate=true)
//        全部绕过 → 无限烧 icloudsky/seedance token(key 曾被耗尽)。
// 新代码:spendGuard 收口限流 + 全局日预算,所有真烧钱入口共用。本测试证:预算耗尽 / 限流触顶 → 拒绝;
//        admin 豁免预算但仍受限流;真 mongo 不需要(mock checkGlobalBudget)。
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { budgetMock } = vi.hoisted(() => ({ budgetMock: vi.fn() }));
vi.mock('@/lib/budget', () => ({ checkGlobalBudget: (...a: any[]) => budgetMock(...a) }));

import { spendGuard } from '@/lib/studio/spend-guard';

let n = 0;
const freshKey = () => `sg-test-${Date.now()}-${n++}`;

beforeEach(() => {
  budgetMock.mockReset();
  budgetMock.mockResolvedValue({ ok: true, used: 0, cap: 200 });
});

describe('spendGuard — 全局日预算闸(F3)', () => {
  it('预算耗尽 + 非豁免 → 429 拒绝(旧 batch/render 根本不查,会越闸烧钱)', async () => {
    budgetMock.mockResolvedValue({ ok: false, used: 200, cap: 200 });
    const d = await spendGuard({ rlKey: freshKey(), rlLimit: 100, rlWindowMs: 60_000 });
    expect(d).not.toBeNull();
    expect(d!.status).toBe(429);
    expect(d!.error).toContain('额度已用完');
    expect(d!.extra).toMatchObject({ used: 200, cap: 200 });
  });

  it('预算充足 → 放行(null)', async () => {
    const d = await spendGuard({ rlKey: freshKey(), rlLimit: 100, rlWindowMs: 60_000 });
    expect(d).toBeNull();
    expect(budgetMock).toHaveBeenCalledTimes(1);
  });

  it('exemptBudget(admin clone)→ 跳过预算查询,放行', async () => {
    budgetMock.mockResolvedValue({ ok: false, used: 999, cap: 200 }); // 即便耗尽
    const d = await spendGuard({ rlKey: freshKey(), rlLimit: 100, rlWindowMs: 60_000, exemptBudget: true });
    expect(d).toBeNull();
    expect(budgetMock).not.toHaveBeenCalled();
  });

  it('预算查询抛错(mongo 隧道抖动)→ fail-open,不阻塞合法生成', async () => {
    budgetMock.mockRejectedValue(new Error('tunnel down'));
    const d = await spendGuard({ rlKey: freshKey(), rlLimit: 100, rlWindowMs: 60_000 });
    expect(d).toBeNull();
  });
});

describe('spendGuard — 限流闸(F3)', () => {
  it('同键超过 rlLimit → 429 过于频繁(限流先于预算,且 admin 也受限)', async () => {
    const key = freshKey();
    // limit=2:前两次放行,第三次拒。
    expect(await spendGuard({ rlKey: key, rlLimit: 2, rlWindowMs: 60_000 })).toBeNull();
    expect(await spendGuard({ rlKey: key, rlLimit: 2, rlWindowMs: 60_000 })).toBeNull();
    const d = await spendGuard({ rlKey: key, rlLimit: 2, rlWindowMs: 60_000, exemptBudget: true });
    expect(d).not.toBeNull();
    expect(d!.status).toBe(429);
    expect(d!.error).toContain('频繁');
    expect(d!.extra).toHaveProperty('retry_after_ms');
  });
});
