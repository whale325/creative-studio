import { describe, it, expect } from 'vitest';
import { buildFullPrompt } from './clone-prompt';
import type { CloneUnit, CloneCharacter } from './clone-types';

const unit = (p: Partial<CloneUnit> = {}): CloneUnit => ({
  id: 'A', unitId: 1, beat: 'HOOK', shotIds: [1], shotsLabel: '镜1', dur: 4.8, odur: 3.6,
  lock: 'MWS手持·紧张', scene: '手机信息流特写', negative: '禁文字', vo: '...', charIds: ['女1'],
  ovrScene: false, ovrVo: false, ...p,
});
const chars: CloneCharacter[] = [
  { id: '女1', label: '女1·主角', emoji: '🧑', rep: 'avatar', lock: true, desc: '亚裔女子', faceLabel: 'Tao' },
  { id: '男2', label: '男2·配角', emoji: '👤', rep: 'ai', lock: false, desc: '男子' },
];

describe('buildFullPrompt', () => {
  it('含场景/运镜/角色(锁脸)/规格/negative 全段', () => {
    const p = buildFullPrompt(unit(), chars);
    expect(p).toContain('手机信息流特写');
    expect(p).toContain('MWS手持·紧张');
    expect(p).toContain('女1');
    expect(p).toContain('锁脸');
    expect(p).toContain('4.8s');
    expect(p).toContain('禁文字');
  });
  it('同框未锁配角标"不锁会漂移"', () => {
    const p = buildFullPrompt(unit({ charIds: ['女1', '男2'] }), chars);
    expect(p).toContain('男2');
    expect(p).toContain('会漂移');
  });
  it('无角色 → 纯场景镜;无 negative → (无)', () => {
    const p = buildFullPrompt(unit({ charIds: [], negative: '' }), chars);
    expect(p).toContain('纯场景镜');
    expect(p).toContain('(无)');
  });
});
