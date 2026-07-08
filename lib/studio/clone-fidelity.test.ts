// clone-fidelity 纯函数单测:happy / edge / 防御。
import { describe, it, expect } from 'vitest';
import {
  voSec, isDrift, aiFaceCount, totalDur, cost, genMin, dims, fidEstimate,
  SD_PRICE, FACE_PRICE,
} from './clone-fidelity';
import { FIXTURE_RUN } from './clone-fixture';
import type { CloneUnit, CloneCharacter } from './clone-types';

const units = () => structuredClone(FIXTURE_RUN.units);
const chars = () => structuredClone(FIXTURE_RUN.chars);

describe('voSec', () => {
  it('去空白后按 4.5 字/秒折算', () => {
    expect(voSec('一二三四五六七八九')).toBeCloseTo(9 / 4.5, 5); // 2s
  });
  it('忽略空格', () => {
    expect(voSec('a b c d e')).toBeCloseTo(5 / 4.5, 5);
  });
});

describe('isDrift', () => {
  it('出现未锁配角 → 漂移', () => {
    const u = units().find((x) => x.id === 'B')!; // 含未锁的男2
    expect(isDrift(u, chars())).toBe(true);
  });
  it('全部锁脸 → 不漂移', () => {
    const u = units().find((x) => x.id === 'A')!; // 仅女1(已锁)
    expect(isDrift(u, chars())).toBe(false);
  });
});

describe('cost / aiFaceCount', () => {
  it('= Σ 时长×单价 + AI生脸×单价', () => {
    const u = units();
    const c = chars(); // 男2=ai 一张
    const expected = u.reduce((s, x) => s + x.dur * SD_PRICE, 0) + 1 * FACE_PRICE;
    expect(aiFaceCount(c)).toBe(1);
    expect(cost(u, c)).toBeCloseTo(expected, 5);
  });
  it('空集不抛错且为 0', () => {
    expect(cost([], [])).toBe(0);
    expect(totalDur([])).toBe(0);
    expect(genMin([])).toBe(1);
  });
});

describe('dims', () => {
  it('四 beat 齐全 → 结构 92', () => {
    expect(dims(units(), chars()).structure).toBe(92);
  });
  it('1/4 单元漂移 → 角色 67', () => {
    expect(dims(units(), chars()).role).toBe(67);
  });
  it('锁住男2 → 角色升到 90', () => {
    const c = chars().map((x) => ({ ...x, lock: true }));
    expect(dims(units(), c).role).toBe(90);
  });
  it('单元A口播超时 → 文案 < 90', () => {
    expect(dims(units(), chars()).script).toBeLessThan(90);
  });
  it('删一个 beat → 结构扣 14', () => {
    const u = units().filter((x) => x.beat !== 'PROOF');
    expect(dims(u, chars()).structure).toBe(92 - 14);
  });
  it('缩短超时口播 → 文案回升', () => {
    const before = dims(units(), chars()).script;
    const u = units();
    const a = u.find((x) => x.id === 'A')!;
    a.vo = '本地人不知道'; // 远短于 4.8s
    expect(dims(u, chars()).script).toBeGreaterThan(before);
  });
});

describe('fidEstimate', () => {
  it('fixture 落在合理区间 [70,85]', () => {
    const v = fidEstimate(units(), chars());
    expect(v).toBeGreaterThanOrEqual(70);
    expect(v).toBeLessThanOrEqual(85);
  });
  it('锁全角色 → 总分上升', () => {
    const base = fidEstimate(units(), chars());
    const c = chars().map((x) => ({ ...x, lock: true }));
    expect(fidEstimate(units(), c)).toBeGreaterThan(base);
  });
  it('空单元 → 0', () => {
    expect(fidEstimate([], chars())).toBe(0);
  });
});

describe('防御:含 0 时长单元不崩', () => {
  it('dur=0 不触发除零', () => {
    const u: CloneUnit[] = [{
      id: 'X', unitId: 9, beat: 'HOOK', shotIds: [], shotsLabel: '', dur: 0, odur: 0,
      lock: '', scene: '', vo: '随便', charIds: [], ovrScene: false, ovrVo: false,
    }];
    const c: CloneCharacter[] = [];
    expect(() => dims(u, c)).not.toThrow();
    expect(Number.isFinite(fidEstimate(u, c))).toBe(true);
  });
});
