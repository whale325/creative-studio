import { describe, it, expect } from 'vitest';
import { fidEstimate, voSec } from './clone-fidelity';
const u = (over: any) => ({ id: 'A', unitId: 1, beat: 'HOOK', shotIds: [1], shotsLabel: '', dur: 8, odur: 8, lock: '', scene: '', vo: '', charIds: [], ovrScene: false, ovrVo: false, ...over });
describe('红队·前端打分脏输入', () => {
  it('vo 非字符串(null)→ 不该崩', () => { expect(() => fidEstimate([u({ vo: null })] as any, [])).not.toThrow(); });
  it('dur=NaN → 不该产出 NaN(脏分)', () => { const s = fidEstimate([u({ dur: NaN })] as any, []); expect(Number.isFinite(s)).toBe(true); });
  it('fidEstimate 恒在 [0,100]', () => { const s = fidEstimate([u({ dur: -5, odur: 0.001, vo: 'x'.repeat(999) })] as any, []); expect(s).toBeGreaterThanOrEqual(0); expect(s).toBeLessThanOrEqual(100); });
});
