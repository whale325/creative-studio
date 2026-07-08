// lib/studio/clone-fidelity.ts — 爆款克隆「复刻度预估 + 成本」纯函数。
//
// 全部出片前可算（无需真生成）：结构/节奏/角色/文案 4 维 → 加权总分。
// 纯函数、无副作用 → 单测覆盖（clone-fidelity.test.ts）。逻辑搬自已验证的可点击原型。

import type { CloneUnit, CloneCharacter, BeatKey } from './clone-types';
import { BEAT_ORDER } from './clone-types';

export const CHARS_PER_SEC = 4.5; // 中文口播语速（字/秒）
export const SD_PRICE = 0.65;     // Seedance 每秒成本代理（¥/s）
export const FACE_PRICE = 2.0;    // gpt-image-2 生脸单价（¥/张）

/** 口播文案预估秒数（去空白字符后按语速折算）。红队加固:vo 非字符串(null/数字)不崩。 */
export function voSec(text: string): number {
  return String(text ?? '').replace(/\s/g, '').length / CHARS_PER_SEC;
}

/** 有限数守卫:NaN/Infinity/非数字 → 0,防脏 dur/odur 污染打分(红队加固)。 */
function finite(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

/** 单元是否存在「配角漂移」：出现的角色里有未锁脸的。 */
export function isDrift(unit: CloneUnit, chars: CloneCharacter[]): boolean {
  return unit.charIds.some((cid) => {
    const ch = chars.find((c) => c.id === cid);
    return !!ch && !ch.lock;
  });
}

/** 需要 AI 生脸的角色数（rep='ai'）。 */
export function aiFaceCount(chars: CloneCharacter[]): number {
  return chars.filter((c) => c.rep === 'ai').length;
}

/** 成片总时长（s）。 */
export function totalDur(units: CloneUnit[]): number {
  return units.reduce((s, u) => s + u.dur, 0);
}

/** 预计成本（¥）= Σ 单元时长×单价 + AI 生脸数×单价。 */
export function cost(units: CloneUnit[], chars: CloneCharacter[]): number {
  return units.reduce((s, u) => s + u.dur * SD_PRICE, 0) + aiFaceCount(chars) * FACE_PRICE;
}

/** 预计生成时长（分钟，粗估）。 */
export function genMin(units: CloneUnit[]): number {
  return Math.max(1, Math.round(units.length * 0.8));
}

export interface FidelityDims {
  structure: number; // beat 数/顺序/时长比 对齐原片
  rhythm: number;    // 各单元时长 vs 原片对应段偏差
  role: number;      // 锁脸覆盖
  script: number;    // VO 时长 vs 单元（超时吞字）
}

/** 4 维复刻度预估（每维 0–100）。 */
export function dims(units: CloneUnit[], chars: CloneCharacter[]): FidelityDims {
  // 结构：缺漏 beat 扣分
  const present = new Set<BeatKey>(units.map((u) => u.beat));
  const missing = BEAT_ORDER.filter((b) => !present.has(b)).length;
  const structure = Math.max(40, 92 - missing * 14);

  // 节奏：单元时长 vs 原片对应段相对偏差
  let dev = 0;
  let n = 0;
  for (const u of units) {
    const d = finite(u.dur); const od = finite(u.odur);
    if (od > 0) { dev += Math.abs(d - od) / od; n += 1; }
  }
  const rhythm = n ? Math.round(Math.max(50, 88 - (dev / n) * 120)) : 80;

  // 角色：锁脸覆盖（漂移单元越多越低）
  const drifty = units.filter((u) => isDrift(u, chars)).length;
  const role = units.length ? Math.round(90 - (drifty / units.length) * 92) : 90;

  // 文案：VO 超时扣分
  let pen = 0;
  for (const u of units) {
    const d = finite(u.dur);
    const over = voSec(u.vo) - d;
    if (over > 0 && d > 0) pen += Math.min(22, Math.round((over / d) * 60));
  }
  const script = Math.max(45, 90 - pen);

  return { structure, rhythm, role, script };
}

/** 复刻度总分（加权）。 */
export function fidEstimate(units: CloneUnit[], chars: CloneCharacter[]): number {
  if (!units.length) return 0;
  const d = dims(units, chars);
  const r = Math.round(d.structure * 0.3 + d.rhythm * 0.25 + d.role * 0.25 + d.script * 0.2);
  // 红队兜底:任何脏数据漏过 → clamp 到 [0,100],绝不产出 NaN/越界脏分。
  return Number.isFinite(r) ? Math.max(0, Math.min(100, r)) : 0;
}
