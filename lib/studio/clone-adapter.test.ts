// adaptRun 单测:用「真实形状」的 skill 输出样本验证三方 join 映射。happy + edge + 防御。
import { describe, it, expect } from 'vitest';
import { adaptRun } from './clone-adapter';
import type { BackendRunBundle, BackendBlueprintShot } from './clone-types';

function shot(p: Partial<BackendBlueprintShot> & { shot_id: number }): BackendBlueprintShot {
  return {
    shot_id: p.shot_id, t_start: p.t_start ?? 0, t_end: p.t_end ?? 0, dur: p.dur ?? 1, frame: p.frame ?? '',
    shot_size: p.shot_size ?? 'MWS', camera: p.camera ?? '手持', scene: p.scene ?? '', subjects: p.subjects ?? '',
    on_screen_text: p.on_screen_text ?? '', emotion: p.emotion ?? '紧张', vo: p.vo ?? '',
    role_in_funnel: p.role_in_funnel ?? 'HOOK', t2v_prompt: p.t2v_prompt ?? '', negative: p.negative ?? '',
  };
}

// 本地警报样本:5 镜 → 4 单元;女1 全程、男2 仅镜3
function sample(): BackendRunBundle {
  return {
    blueprint: {
      video: { path: 'x.mp4' }, spec: { duration: 14.2, width: 1080, height: 1920, platform: 'TikTok', author: '@c' },
      shots: [
        shot({ shot_id: 1, dur: 1.8, role_in_funnel: 'HOOK', vo: '大多数本地人不知道', emotion: '悬念', camera: '直视' }),
        shot({ shot_id: 2, dur: 1.8, role_in_funnel: 'HOOK', vo: '这免费 app 能提前 20 分钟收警报' }),
        shot({ shot_id: 3, dur: 3.0, role_in_funnel: 'BRIDGE', vo: '我邻居上周靠它躲过事故', subjects: '女子,男子' }),
        shot({ shot_id: 4, dur: 5.0, role_in_funnel: 'PROOF', vo: '接入本地警情和天气源' }),
        shot({ shot_id: 5, dur: 2.6, role_in_funnel: 'CTA', vo: '免费,搜 NewsBreak' }),
      ],
    },
    genPlan: {
      video: {}, spec: {},
      units: [
        { unit_id: 1, beat: 'HOOK', shot_ids: [1, 2], unit_dur: 4.8, gen_duration: 5, merged_prompt: '手机信息流特写', negative: '禁文字水印', ref_char: '女1', ref_url: 'https://f/woman.png', ref_asset_id: 'asset_w', rep_frame: '' },
        { unit_id: 2, beat: 'BRIDGE', shot_ids: [3], unit_dur: 3.0, gen_duration: 3, merged_prompt: '女子递手机给男子', negative: '', ref_char: '女1', ref_url: 'https://f/woman.png', ref_asset_id: 'asset_w', rep_frame: '' },
        { unit_id: 3, beat: 'PROOF', shot_ids: [4], unit_dur: 5.2, gen_duration: 5, merged_prompt: '数据弹窗时间线', negative: '', ref_char: '女1', ref_url: 'https://f/woman.png', ref_asset_id: 'asset_w', rep_frame: '' },
        { unit_id: 4, beat: 'CTA', shot_ids: [5], unit_dur: 2.6, gen_duration: 3, merged_prompt: 'app 图标下载', negative: '', ref_char: '女1', ref_url: 'https://f/woman.png', ref_asset_id: 'asset_w', rep_frame: '' },
      ],
    },
    bible: {
      characters: [
        { char_id: '女1', desc: '年轻女子', ref_url: 'https://f/woman.png', asset_id: 'asset_w', source: 'ai', shot_ids: [1, 2, 3, 4, 5] },
        { char_id: '男2', desc: '男子', ref_url: '', asset_id: null, source: 'ai', shot_ids: [3] },
      ],
    },
  };
}

describe('adaptRun · units', () => {
  it('单元数 + 字母 id + beat 归一', () => {
    const r = adaptRun(sample());
    expect(r.units.map((u) => u.id)).toEqual(['A', 'B', 'C', 'D']);
    expect(r.units.map((u) => u.beat)).toEqual(['HOOK', 'BRIDGE', 'PROOF', 'CTA']);
  });
  it('scene←merged_prompt;vo← 本单元 blueprint 镜头 vo 拼接', () => {
    const r = adaptRun(sample());
    expect(r.units[0].scene).toBe('手机信息流特写');
    expect(r.units[0].vo).toBe('大多数本地人不知道 这免费 app 能提前 20 分钟收警报');
  });
  it('negative←gen_plan.negative;角色 desc←bible.desc(脚本/提示词透出)', () => {
    const r = adaptRun(sample());
    expect(r.units[0].negative).toBe('禁文字水印');
    expect(r.chars.find((c) => c.id === '女1')!.desc).toBe('年轻女子');
    expect(r.chars.find((c) => c.id === '男2')!.desc).toBe('男子');
  });
  it('odur← 本单元原镜 dur 之和', () => {
    const r = adaptRun(sample());
    expect(r.units[0].odur).toBeCloseTo(3.6, 5); // 镜1+镜2 = 1.8+1.8
    expect(r.units[2].odur).toBeCloseTo(5.0, 5);
  });
  it('charIds← bible 角色 shot_ids 与单元 shot_ids 相交', () => {
    const r = adaptRun(sample());
    expect(r.units[0].charIds).toEqual(['女1']);       // 单元A 镜1,2 → 仅女1
    expect(r.units[1].charIds).toEqual(['女1', '男2']); // 单元B 镜3 → 同框
  });
  it('lock← 首镜景别/运镜/情绪', () => {
    expect(adaptRun(sample()).units[0].lock).toContain('MWS');
  });
});

describe('adaptRun · chars', () => {
  it('出现最多者=主角;锁脸由 asset_id/ref_url 决定', () => {
    const r = adaptRun(sample());
    const w = r.chars.find((c) => c.id === '女1')!;
    const m = r.chars.find((c) => c.id === '男2')!;
    expect(w.label).toContain('主角');
    expect(w.lock).toBe(true);          // 有 asset_id → 硬锁
    expect(w.faceId).toBe('asset_w');
    expect(m.label).toContain('配角');
    expect(m.lock).toBe(false);         // 无 ref/asset → 不锁(会漂移)
    expect(m.rep).toBe('ai');
    expect(m.faceUrl).toBeUndefined();
  });
});

describe('adaptRun · origBeats', () => {
  it('按 role_in_funnel 连续聚段求时长', () => {
    const r = adaptRun(sample());
    expect(r.origBeats).toEqual([
      { beat: 'HOOK', dur: 3.6 }, { beat: 'BRIDGE', dur: 3.0 },
      { beat: 'PROOF', dur: 5.0 }, { beat: 'CTA', dur: 2.6 },
    ]);
  });
});

describe('adaptRun · 防御(外部 JSON 不可信)', () => {
  it('单元含 blueprint 缺失的 shot_id 不崩,odur 回退 unit_dur、vo 空', () => {
    const b = sample();
    b.genPlan.units.push({ unit_id: 5, beat: 'PROOF', shot_ids: [99], unit_dur: 3.0, gen_duration: 3, merged_prompt: 'x', negative: '', ref_char: null, ref_url: null, ref_asset_id: null, rep_frame: '' });
    const r = adaptRun(b);
    const u = r.units.find((x) => x.unitId === 5)!;
    expect(u.odur).toBe(3.0);
    expect(u.vo).toBe('');
  });
  it('空 bible → chars 空、units charIds 空,不抛', () => {
    const b = sample(); b.bible.characters = [];
    const r = adaptRun(b);
    expect(r.chars).toEqual([]);
    expect(r.units.every((u) => u.charIds.length === 0)).toBe(true);
  });
  it('未知 role_in_funnel → 归一为 HOOK', () => {
    const b = sample(); b.genPlan.units[0].beat = 'weird_beat';
    expect(adaptRun(b).units[0].beat).toBe('HOOK');
  });
  it('完全空 bundle 不抛', () => {
    const empty: BackendRunBundle = { blueprint: { video: {}, spec: {}, shots: [] }, genPlan: { video: {}, spec: {}, units: [] }, bible: { characters: [] } };
    expect(() => adaptRun(empty)).not.toThrow();
    expect(adaptRun(empty).units).toEqual([]);
  });
});
