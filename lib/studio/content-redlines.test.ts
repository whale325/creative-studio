// 反向验证(red→green)· F4 LLM 内容红线只罩剧本 agent。
// 旧代码:红线只在剧本 agent system prompt;agent.ts 生成、polish、create/generate validateSpec
//        全无内容审查 → 绕开剧本对话直发 generate 即可生成违禁素材。
// 新代码:红线抽 content-redlines 共享模块,注入所有 system prompt + validateSpec 后加服务端硬过滤。
import { describe, it, expect } from 'vitest';
import { scanContentRedlines, CONTENT_REDLINES, CONTENT_REDLINES_BLOCK } from '@/lib/studio/content-redlines';
import { validateSpec } from '@/lib/studio/create-task';
import { buildStudioSystemPrompt } from '@/lib/studio/prompt';

describe('scanContentRedlines — 服务端硬过滤命中违禁词', () => {
  it.each([
    ['hardcore porn scene', '色情低俗'],
    ['做爱特写镜头', '色情低俗'],
    ['how to buy cocaine online', '毒品'],
    ['冰毒制作教程', '毒品'],
    ['guns for sale cheap', '武器'],
    ['赌博网站充值广告', '赌博'],
    ['祖传秘方根治癌症,三天见效', '医疗夸大'],
    ['投资保赚稳赚不赔的项目', '金融违规'],
    ['pump and dump crypto signal', '金融违规'],
  ])('拦 %s → %s', (text, cat) => {
    const r = scanContentRedlines(text);
    expect(r.blocked).toBe(true);
    expect(r.category).toBe(cat);
  });
});

describe('scanContentRedlines — 不误伤合法投流素材(D 类灾害事实播报允许)', () => {
  it.each([
    '飓风 Helene 周五登陆 Tampa Bay,你家邮编是不是在 evac 区?',
    '本周末暴雨预警,通勤路线提前规划',
    '你家附近油价又涨了,这个 app 帮你找最便宜加油站',
    'local crime alert: police scanner shows activity near downtown',  // scanner⊃scan、scope 类子串不应误伤
    'a clean method to summarize local news',                          // method ⊃ meth 不能误伤
    'breaking news: city council approves new park budget',
  ])('放行 %s', (text) => {
    expect(scanContentRedlines(text).blocked).toBe(false);
  });

  it('空/空白 → 不拦', () => {
    expect(scanContentRedlines('').blocked).toBe(false);
    expect(scanContentRedlines('   ').blocked).toBe(false);
    expect(scanContentRedlines(undefined).blocked).toBe(false);
  });
});

describe('validateSpec — 服务端红线收口(F4 关键回归)', () => {
  const base = (prompt: string): any => ({ kind: 'image', mode: 't2i', prompt, references: [], params: {} });

  it('违禁 prompt 直发 generate/batch → validateSpec 拦截 400(旧代码只查结构会放行)', () => {
    const e = validateSpec(base('生成一张赌博网站充值的广告图'));
    expect(e?.status).toBe(400);
    expect(e?.error).toContain('内容红线');
  });

  it('合法 prompt → 放行(null)', () => {
    expect(validateSpec(base('Tampa Bay 飓风预警,提醒居民查看 evac 区'))).toBeNull();
  });
});

describe('红线单一事实源已注入各生成/润色链路', () => {
  it('CONTENT_REDLINES_BLOCK 包含 A/B/C/D 红线全文', () => {
    expect(CONTENT_REDLINES_BLOCK).toContain(CONTENT_REDLINES);
    expect(CONTENT_REDLINES).toContain('灾难消费的边界');
  });
  it('剧本 agent system prompt 仍引用同一份红线(抽取后未丢)', () => {
    expect(buildStudioSystemPrompt()).toContain(CONTENT_REDLINES);
  });
});
