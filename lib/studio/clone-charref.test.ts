import { describe, it, expect } from 'vitest';
import { refSourceLabel } from './clone-types';
import type { CloneCharacter } from './clone-types';

const c = (p: Partial<CloneCharacter> = {}): CloneCharacter => ({
  id: '女1', label: '女1·主角', emoji: '🧑', rep: 'ai', lock: false, desc: '亚裔女子', ...p,
});

describe('refSourceLabel', () => {
  it('keep → 原片脸不另生成', () => {
    expect(refSourceLabel(c({ rep: 'keep' }))).toBe('原片脸(不另生成)');
  });
  it('ai → AI 按提示词生成', () => {
    expect(refSourceLabel(c({ rep: 'ai' }))).toBe('AI 按提示词生成');
  });
  it('avatar → 回显 faceLabel,缺省回退「我的 avatar」', () => {
    expect(refSourceLabel(c({ rep: 'avatar', faceLabel: '我的 avatar·Tao' }))).toBe('我的 avatar·Tao');
    expect(refSourceLabel(c({ rep: 'avatar', faceLabel: undefined }))).toBe('我的 avatar');
  });
  it('upload → 有 faceLabel 拼接具体名,缺省回退「上传真人照」', () => {
    expect(refSourceLabel(c({ rep: 'upload', faceLabel: '邻居张姐' }))).toBe('上传真人照 · 邻居张姐');
    expect(refSourceLabel(c({ rep: 'upload', faceLabel: undefined }))).toBe('上传真人照');
  });
});
