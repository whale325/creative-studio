// lib/studio/clone-prompt.ts — 把一个生成单元的碎片(场景/运镜/角色/时长/negative)
// 组装成「实际发给 Seedance 的完整复刻提示词」。纯函数,随编辑实时重算,UI 只读预览。
// 对齐 generate.py/gateway:create_video(merged_prompt, duration, ratio, reference_image/asset_id, negative)。

import type { CloneUnit, CloneCharacter } from './clone-types';
import { REP_LABEL } from './clone-types';

/** 组装整条复刻提示词(多行可读)。chars 仅用本单元出现的。 */
export function buildFullPrompt(unit: CloneUnit, chars: CloneCharacter[], ratio = '9:16 竖屏'): string {
  const appearing = chars.filter((c) => unit.charIds.includes(c.id));
  const lines: string[] = [];
  lines.push(`【画面/动作】${unit.scene || '(空)'}`);
  if (unit.lock) lines.push(`【运镜/情绪】${unit.lock}`);
  if (appearing.length) {
    for (const c of appearing) {
      const face = c.lock
        ? `锁脸(reference_image:${c.faceLabel || REP_LABEL[c.rep]})`
        : '不锁(纯 T2V,会漂移)';
      const desc = c.desc ? ` — ${c.desc}` : '';
      lines.push(`【角色 ${c.id}】${REP_LABEL[c.rep]} · ${face}${desc}`);
    }
  } else {
    lines.push('【角色】无(纯场景镜)');
  }
  lines.push(`【规格】时长 ~${unit.dur.toFixed(1)}s · ${ratio}`);
  lines.push(`【negative】${unit.negative || '(无)'}`);
  return lines.join('\n');
}

/** 全片剧本:所有单元的完整提示词拼成一份(供一键复制整片)。 */
export function buildAllPrompts(units: CloneUnit[], chars: CloneCharacter[]): string {
  return units
    .map((u) => `══ 单元 ${u.id} · ${u.beat} · ${u.dur.toFixed(1)}s ══\n${buildFullPrompt(u, chars)}`)
    .join('\n\n');
}
