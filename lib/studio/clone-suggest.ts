// lib/studio/clone-suggest.ts — 真 AI 补镜副驾:调 icloudsky /v1/chat/completions(OpenAI 兼容)
// 分析当前克隆蓝图(单元 beat/场景/文案),产出一个「缺失镜头」建议(插哪、拍什么、口播、时长)。
// env:ICLOUDSKY_BASE_URL + ICLOUDSKY_API_KEY(app.env 现成)。失败 → 返回 error,前端诚实提示不崩。

export interface SuggestUnitInput { id: string; beat: string; scene: string; vo: string; dur: number }
export interface ShotSuggestion {
  insertAfterBeat: string;   // 插在哪个 beat 之后(HOOK/BRIDGE/PROOF/CTA)
  beat: string;              // 新单元的 beat
  reason: string;            // 为什么缺这一镜(转化/叙事缺口)
  scene: string;            // 镜头脚本(T2V 提示词)
  vo: string;               // 口播文案
  dur: number;               // 建议时长(秒)
}

const ICS_BASE = (process.env.ICLOUDSKY_BASE_URL || 'https://vertex-api.icloudsky.com').replace(/\/+$/, '');
const CHAT_MODEL = process.env.VSB_SUGGEST_MODEL || process.env.VSB_VISION_MODEL || 'gpt-5.1';

const BEATS = ['HOOK', 'BRIDGE', 'PROOF', 'CTA'];
const SYS = `你是短视频爆款结构副驾。给定一条已拆解的爆款的所有单元(按 beat 顺序),找出**转化漏斗里缺失的那一镜**(常见:HOOK 后缺痛点放大、PROOF 段缺社会认同/数据佐证、CTA 前缺紧迫感)。只提**一个**最高价值的补镜建议。严格输出 JSON,字段:
- insertAfterBeat: 必须是 ${BEATS.join('/')} 之一(新镜插在这个 beat 之后),**不要用数字序号**
- beat: 必须是 ${BEATS.join('/')} 之一(新镜自身的 beat)
- reason: 为什么缺这一镜(中文)
- scene: 中文镜头脚本/T2V 提示词
- vo: 中文口播,≤该时长×4.5 字
- dur: 秒,2-5 的数字
不要 markdown,不要解释,只 JSON。`;

/** 归一化 beat:LLM 可能返回数字序号/小写/未知 → 落到合法枚举,默认 PROOF。 */
function normBeat(v: unknown): string {
  const s = String(v ?? '').toUpperCase().trim();
  return BEATS.includes(s) ? s : 'PROOF';
}

/** 真调 icloudsky chat 产出补镜建议。无 key / 网络失败 / JSON 解析失败 → { error }。 */
export async function suggestShot(title: string, units: SuggestUnitInput[]): Promise<ShotSuggestion | { error: string }> {
  const key = process.env.ICLOUDSKY_API_KEY;
  if (!key) return { error: '未配置 ICLOUDSKY_API_KEY' };
  if (!units.length) return { error: '蓝图为空,无法分析' };

  const userText = `爆款标题:${title}\n现有单元(按顺序):\n` +
    units.map((u, i) => `${i + 1}. [${u.beat}] ${u.dur}s · 画面:${u.scene} · 口播:${u.vo}`).join('\n') +
    `\n\n请给出唯一最高价值的补镜建议(JSON)。`;

  let raw: string;
  try {
    const r = await fetch(`${ICS_BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: CHAT_MODEL,
        messages: [{ role: 'system', content: SYS }, { role: 'user', content: userText }],
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!r.ok) return { error: `LLM ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}` };
    const j = await r.json();
    raw = j?.choices?.[0]?.message?.content ?? '';
  } catch (e: any) {
    return { error: `LLM 调用失败: ${String(e?.message || e).slice(0, 200)}` };
  }

  try {
    const m = raw.match(/\{[\s\S]*\}/);            // 容错:剥离可能的代码围栏
    const o = JSON.parse(m ? m[0] : raw);
    const dur = Number(o.dur);
    return {
      insertAfterBeat: normBeat(o.insertAfterBeat ?? o.beat),
      beat: normBeat(o.beat),
      reason: String(o.reason || '补强转化缺口'),
      scene: String(o.scene || ''),
      vo: String(o.vo || ''),
      dur: Number.isFinite(dur) ? Math.max(2, Math.min(5, dur)) : 3,
    };
  } catch {
    return { error: '建议解析失败(LLM 未返回合法 JSON)' };
  }
}
