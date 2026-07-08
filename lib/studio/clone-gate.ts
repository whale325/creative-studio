// lib/studio/clone-gate.ts — 复刻基线「省钱闸门」的纯决策逻辑(从 CloneStudio 抽出,便于单测)。
// 闸门铁律:标准答案(复刻基线)失效后,绝不能继续花大钱替换出片。
import type { CloneUnit } from './clone-types';

/** 默认代表单元 = 首个 HOOK + 首个 PROOF(都没有则回退头一个)。对齐原型 ['A','C']。 */
export function defaultBaseSel(units: CloneUnit[]): Set<string> {
  const ids = new Set<string>();
  const hook = units.find((u) => u.beat === 'HOOK'); if (hook) ids.add(hook.id);
  const proof = units.find((u) => u.beat === 'PROOF'); if (proof) ids.add(proof.id);
  if (!ids.size && units[0]) ids.add(units[0].id);
  return ids;
}

/** 编辑了某单元内容 → 是否让复刻基线失效:仅当已达标 且 该单元是代表单元(基线输入变了)。 */
export function baselineInvalidatedByEdit(editedUnitId: string, baseSel: Set<string>, basePassed: boolean): boolean {
  return basePassed && baseSel.has(editedUnitId);
}

/** toggle 代表单元后兜底:空集时加回 fallback(至少留一个),保证基线总有输入。 */
export function ensureNonEmptyBaseSel(next: Set<string>, fallbackId: string | undefined): Set<string> {
  if (next.size === 0 && fallbackId) next.add(fallbackId);
  return next;
}
