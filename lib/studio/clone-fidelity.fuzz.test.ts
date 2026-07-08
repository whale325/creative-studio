// Fuzz:随机脏 units/chars 喂 fidEstimate,property = ① 恒不崩 ② 恒在 [0,100] 整数。
// 红队加固验收:vision/adapter 可能喂任意脏数据,打分必须鲁棒。≥2000 runs + shrinking。
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { fidEstimate, dims } from './clone-fidelity';

// 故意混入脏值:NaN/Infinity/负数/null/超长/非字符串 —— 模拟 LLM/adapter 污染。
const dirtyNum = fc.oneof(fc.integer(), fc.double(), fc.constant(NaN), fc.constant(Infinity),
  fc.constant(-Infinity), fc.constant(-999), fc.constant(null as any), fc.constant(undefined as any));
const dirtyStr = fc.oneof(fc.string(), fc.constant(null as any), fc.constant(undefined as any),
  fc.integer() as any, fc.string({ minLength: 0, maxLength: 5000 }));
const unitArb = fc.record({
  id: fc.string(), unitId: fc.integer(), beat: fc.constantFrom('HOOK', 'BRIDGE', 'PROOF', 'CTA', 'X' as any),
  shotIds: fc.array(fc.integer()), shotsLabel: fc.string(),
  dur: dirtyNum, odur: dirtyNum, lock: fc.string(), scene: fc.string(),
  vo: dirtyStr, charIds: fc.array(fc.string()), ovrScene: fc.boolean(), ovrVo: fc.boolean(),
});
const charArb = fc.record({ id: fc.string(), label: fc.string(), emoji: fc.string(),
  rep: fc.constantFrom('avatar', 'ai', 'upload', 'keep' as any), lock: fc.boolean() });

describe('Fuzz · fidEstimate 脏输入鲁棒(2000 runs)', () => {
  it('任意脏 units/chars → 不崩 且 分∈[0,100]整数', () => {
    fc.assert(fc.property(fc.array(unitArb, { maxLength: 12 }), fc.array(charArb, { maxLength: 6 }),
      (units, chars) => {
        const s = fidEstimate(units as any, chars as any);
        expect(Number.isInteger(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(100);
      }), { numRuns: 2000 });
  });
  it('dims 各维 → 恒为有限数(不传染 NaN)', () => {
    fc.assert(fc.property(fc.array(unitArb, { maxLength: 12 }), fc.array(charArb, { maxLength: 6 }),
      (units, chars) => {
        const d = dims(units as any, chars as any);
        for (const k of ['structure', 'rhythm', 'role', 'script'] as const) expect(Number.isFinite(d[k])).toBe(true);
      }), { numRuns: 2000 });
  });
});
