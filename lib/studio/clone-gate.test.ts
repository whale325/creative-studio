import { describe, it, expect } from 'vitest';
import { defaultBaseSel, baselineInvalidatedByEdit, ensureNonEmptyBaseSel } from './clone-gate';
import type { CloneUnit } from './clone-types';

const u = (id: string, beat: CloneUnit['beat']): CloneUnit => ({
  id, unitId: id.charCodeAt(0), beat, shotIds: [], shotsLabel: '', dur: 1, odur: 1,
  lock: '', scene: '', negative: '', vo: '', charIds: [], ovrScene: false, ovrVo: false,
});

describe('defaultBaseSel', () => {
  it('选首个 HOOK + 首个 PROOF', () => {
    const s = defaultBaseSel([u('A', 'HOOK'), u('B', 'BRIDGE'), u('C', 'PROOF'), u('D', 'CTA')]);
    expect([...s].sort()).toEqual(['A', 'C']);
  });
  it('无 HOOK/PROOF → 回退头一个', () => {
    expect([...defaultBaseSel([u('A', 'BRIDGE'), u('B', 'CTA')])]).toEqual(['A']);
  });
  it('空 units → 空集(不崩)', () => {
    expect(defaultBaseSel([]).size).toBe(0);
  });
});

describe('baselineInvalidatedByEdit · 闸门核心', () => {
  const sel = new Set(['A', 'C']);
  it('已达标 + 改的是代表单元 → 失效(true)', () => {
    expect(baselineInvalidatedByEdit('A', sel, true)).toBe(true);
  });
  it('已达标 + 改的不是代表单元 → 不失效(false)', () => {
    expect(baselineInvalidatedByEdit('B', sel, true)).toBe(false);
  });
  it('未达标 → 改啥都不触发失效(还没标准答案)', () => {
    expect(baselineInvalidatedByEdit('A', sel, false)).toBe(false);
  });
});

describe('ensureNonEmptyBaseSel', () => {
  it('空集 → 加回 fallback', () => {
    expect([...ensureNonEmptyBaseSel(new Set(), 'A')]).toEqual(['A']);
  });
  it('非空 → 原样', () => {
    expect([...ensureNonEmptyBaseSel(new Set(['B']), 'A')]).toEqual(['B']);
  });
  it('空集 + 无 fallback → 仍空(不崩)', () => {
    expect(ensureNonEmptyBaseSel(new Set(), undefined).size).toBe(0);
  });
});
