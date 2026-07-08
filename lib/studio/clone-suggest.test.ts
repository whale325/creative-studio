// suggestShot 测:真调形状(OpenAI 兼容 /v1/chat/completions)+ 容错(无 key / 非 ok / 脏 JSON / dur 钳位)。
// 反向验证:无 key 必须早返回 error 不发请求;dur 越界必须钳到 [2,5]。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { suggestShot } from './clone-suggest';

const realFetch = globalThis.fetch;
const UNITS = [{ id: 'A', beat: 'HOOK', scene: '开场', vo: '你不知道', dur: 3 }];

beforeEach(() => { process.env.ICLOUDSKY_API_KEY = 'sk-test'; });
afterEach(() => { globalThis.fetch = realFetch; });

const mockChat = (content: string, ok = true, status = 200) => {
  globalThis.fetch = vi.fn(async () => ({ ok, status, json: async () => ({ choices: [{ message: { content } }] }), text: async () => 'err' })) as any;
};

describe('suggestShot · 真 LLM 补镜', () => {
  it('无 ICLOUDSKY_API_KEY → error,不发请求', async () => {
    delete process.env.ICLOUDSKY_API_KEY;
    const spy = vi.fn(); globalThis.fetch = spy as any;
    const r = await suggestShot('t', UNITS);
    expect('error' in r).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it('空 units → error(没蓝图不分析)', async () => {
    expect('error' in (await suggestShot('t', []))).toBe(true);
  });

  it('正常 JSON → 解析出建议;dur 越界(99)钳到 ≤5', async () => {
    mockChat(JSON.stringify({ insertAfterBeat: 'PROOF', beat: 'PROOF', reason: '缺社会认同', scene: '路人采访', vo: '都在用', dur: 99 }));
    const r = await suggestShot('标题', UNITS);
    expect('error' in r).toBe(false);
    if (!('error' in r)) { expect(r.beat).toBe('PROOF'); expect(r.dur).toBe(5); }
  });

  it('代码围栏包裹的 JSON 也能剥离解析', async () => {
    mockChat('```json\n{"insertAfterBeat":"HOOK","beat":"BRIDGE","reason":"x","scene":"y","vo":"z","dur":2}\n```');
    const r = await suggestShot('t', UNITS);
    expect('error' in r).toBe(false);
    if (!('error' in r)) expect(r.beat).toBe('BRIDGE');
  });

  it('LLM 返回数字序号 beat(实测过的脏数据)→ 归一化到合法 beat,不丢', async () => {
    mockChat(JSON.stringify({ insertAfterBeat: 2, beat: 2.5, reason: 'x', scene: 'y', vo: 'z', dur: 4 }));
    const r = await suggestShot('t', UNITS);
    expect('error' in r).toBe(false);
    if (!('error' in r)) {
      expect(['HOOK', 'BRIDGE', 'PROOF', 'CTA']).toContain(r.insertAfterBeat); // 不再是 "2"
      expect(['HOOK', 'BRIDGE', 'PROOF', 'CTA']).toContain(r.beat);
    }
  });

  it('LLM 非 200 → error', async () => {
    mockChat('', false, 502);
    expect('error' in (await suggestShot('t', UNITS))).toBe(true);
  });

  it('脏内容(非 JSON)→ 解析失败 error', async () => {
    mockChat('这不是 JSON 只是闲聊');
    expect('error' in (await suggestShot('t', UNITS))).toBe(true);
  });
});
