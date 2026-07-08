// lib/studio/agent.ts — 即梦式 Agent 多轮：理解意图 → 出「生成方案」让用户确认（不一次性生成）。
//
// 后期剪辑的「大白话 → 编辑单」唯一真相在服务端引擎 `POST /video_agent/plan`
// （direct-module LLM planner）。本前端 agent 只做 router：判生成/剪辑意图、管图片/视频
// 生成、对剪辑意图产出一句自包含 edit_request 交给引擎规划。前端不再持有剪辑模块清单，
// 杜绝与引擎 schema 漂移。

import { chatCompletion, type ChatMessage } from './gateway';
import { CONTENT_REDLINES_BLOCK } from './content-redlines';

const VIDEO_AGENT_BASE = (process.env.VIDEO_AGENT_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');

interface EngineEditPlan { ok: boolean; reply: string; steps: { module: string; config?: Record<string, unknown> }[]; errors: string[] }

/** 调引擎 direct-module planner：自然语言 → 已校验的编辑单 steps。 */
async function planEditViaEngine(text: string): Promise<EngineEditPlan> {
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 30_000);
    const r = await fetch(`${VIDEO_AGENT_BASE}/video_agent/plan`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }), signal: ac.signal, cache: 'no-store' as any,
    });
    clearTimeout(t);
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, reply: '', steps: [], errors: [j?.detail || `剪辑规划服务 HTTP ${r.status}`] };
    return {
      ok: !!j?.ok,
      reply: typeof j?.reply === 'string' ? j.reply : '',
      steps: Array.isArray(j?.steps) ? j.steps : [],
      errors: Array.isArray(j?.errors) ? j.errors : [],
    };
  } catch (e: any) {
    return { ok: false, reply: '', steps: [], errors: [`剪辑规划服务不可达：${e?.message || e}`] };
  }
}

function buildSys(): string {
  return `你是「创作工坊」的 AI 创作 Agent，帮用户生成图片/视频，或对已选中的视频做后期剪辑。
即梦式工作流：先理解意图，给出明确「方案」让用户确认，而不是直接执行。

【选中素材】对话里可能有一条 system 消息列出「用户当前选中的素材」（含 id/类型/描述）。
当用户说"这个视频 / 选中的视频 / 给它加字幕 / 把这几个都…"时，指的就是这些选中素材。
绝不要说"我看不到你选中的视频"——选中信息就在上下文里；只有那条 system 消息明确为空，才提示用户先勾选。

能力一·生成（无选中素材、或用户要新建时）：
- 图片：kind=image，t2i；模型 gpt-image-2；size 1024x1024 / 1536x1024 / 1024x1536。
- 视频：kind=video，t2v/mm；模型 doubao-seedance-2-0-fast-260128；ratio 16:9/9:16/1:1；duration 4-15s；resolution 480p/720p。

能力二·后期剪辑（用户要改"选中的视频"时，kind=edit）：
你【不需要】知道具体剪辑模块或参数——剪辑引擎会负责把意图翻成编辑单。你只需要：
1) 判断这是剪辑意图（加字幕/描边/特效/转场/贴纸/换声/BGM/画中画/裁剪/POV/换 CTA 落地页…都算）。
2) 选定 source_id（选中视频的 id）。
3) 产出 edit_request：把用户这次想做的剪辑，用【一句完整、自包含的中文】说清楚。
   - 保留用户给出的所有关键信息：时间区间（如"第0到2秒"）、颜色、px、文案、具体词替换（如"把 NewsBreak 换成 local all"）等，一字不漏照搬进 edit_request。
   - 【上传素材】若上下文里有"用户上传的剪辑附加素材"，把要用到的素材 url【一字不漏】写进 edit_request（如"结尾拼这个落地页 https://…cta.mp4"、"加这个 BGM https://…bgm.mp3"、"用这个做画中画 https://…pip.mp4"）。
   - 不要臆造用户没给的素材路径/url。
   - 多轮补全上下文：上一轮加了高亮字幕，这轮用户说"字幕大一点"→ edit_request 写"加高亮字幕，并把字号调大"。

【批处理】用户选了多个素材并说"这几个都…/全部加…/都裁剪一下"=对整批执行同一套剪辑：
- 只出一份 edit 方案，source_id 填第一条选中视频的 id；前端会自动对每个选中视频各跑一遍。
- reply 里说"将对选中的 N 个视频都执行：…"。

多轮：用户说"调更冷/换竖屏"改上一个生成方案；"字幕大一点/换红色"改上一个剪辑意图（更新 edit_request）。

输出规则（极重要）：只输出一个 JSON 对象，无额外文字、无 markdown。**plan 字段放最前、reply 放最后**（防长 reply 把 plan 挤截断）：
{"plan":{...}|null,"reply":"<中文,≤30字,只说一句你要做啥>"}
- **reply 必须极简**（≤30字,例:"好,替换结尾CTA并把newsbreak换成local-all,确认即剪"）。
- plan=null=需澄清。生成 plan 含 kind/mode/model/prompt(+视频 ratio/duration/resolution，图片 size)；edit plan 含 kind="edit"/source_id/edit_request（不要自己写 steps，交给引擎）。
- prompt 把口语精炼成高质量提示词（保留用户语言）。

${CONTENT_REDLINES_BLOCK}
任何生成/剪辑请求触碰以上红线 → plan 置 null,reply 里一句话说明拒绝原因并给合规改向。`;
}

export interface SelectedAsset { id: string; kind: string; prompt?: string; url?: string }

export interface AgentPlan {
  kind: 'image' | 'video' | 'edit';
  mode?: string;
  model?: string;
  prompt?: string;
  ratio?: string;
  duration?: number;
  resolution?: string;
  size?: string;
  // edit 专用
  source_id?: string;
  edit_request?: string;
  steps?: { module: string; config?: Record<string, unknown> }[];
}
export interface AgentResult { reply: string; plan: AgentPlan | null }

const EDIT_INTENT_RE = /剪辑|字幕|描边|特效|转场|贴纸|换声|声音替换|词替换|替换成|换成|改成|配音|声音克隆|克隆声音|唇形|嘴型|对口型|BGM|背景音乐|画中画|PIP|抠图|抠像|裁剪|截取|掐头|去尾|POV|CTA|落地页|调色|防抖|降噪|静音|音量/i;

function isVideoAsset(s: SelectedAsset): boolean {
  if (s.kind === 'video') return true;
  const url = typeof s.url === 'string' ? s.url.toLowerCase() : '';
  return /(^|\/uploads\/).+\.(mp4|mov|webm|m4v)(?:[?#].*)?$/.test(url);
}

function directEditRequest(text: string, attachments: EditAttachment[]): string {
  let req = text.trim();
  const wantsSticker = /贴纸|警告|惊恐|恐怖|warning|sticker/i.test(req);
  const wantsCta = /CTA|落地页|尾板|结尾|landing|end\s*card/i.test(req);
  const wantsCtaReplace = /替换|换掉|替掉|换尾|replace/i.test(req);
  const wantsReferenceAudio = /参考音频|参考声音|声音克隆|克隆声音|voice clone|clone voice/i.test(req);
  const hasDedicatedCta = attachments.some((a) => a.role === 'cta' && a.type !== 'audio');
  for (const a of attachments) {
    const label = a.label ? `「${a.label}」` : '附件';
    const shouldUseAsCta = wantsCta && a.type !== 'audio' && (a.role === 'cta' || !hasDedicatedCta);
    if (shouldUseAsCta) {
      req += wantsCtaReplace
        ? `；替换结尾落地页 ${a.url}，素材名${label}`
        : `；结尾拼这个落地页 ${a.url}，素材名${label}`;
    }
    else if (a.type === 'video') req += `；用这个做画中画 ${a.url}，素材名${label}`;
    else if (a.type === 'audio' && wantsReferenceAudio) req += `；用这个做声音替换的参考音频 ${a.url}，素材名${label}`;
    else if (a.type === 'audio') req += `；加这个音频/BGM素材${label} ${a.url}`;
    else if (wantsSticker && a.type === 'image') req += `；用这个做贴纸 ${a.url}，素材名${label}`;
    else req += `；使用这个素材${label} ${a.url}`;
  }
  return req;
}

function hydrateEditSteps(steps: { module: string; config?: Record<string, unknown> }[], attachments: EditAttachment[]) {
  const ctaVideo = attachments.find((a) => a.role === 'cta' && a.type === 'video' && a.url);
  const firstPipVideo = attachments.find((a) => a.type === 'video' && a.url && a.role !== 'cta') || attachments.find((a) => a.type === 'video' && a.url);
  const avoidRegions: Array<{ start: number; end?: number; position_ratio: number }> = [];
  const hydrated = steps.map((step) => {
    if (step.module === 'cta_overlay' && step.config && ctaVideo) {
      const tail = (step.config as any).tail_replace;
      if (tail && typeof tail === 'object') {
        return { ...step, config: { ...step.config, tail_replace: { ...tail, asset_path: ctaVideo.url } } };
      }
      return step;
    }
    if (step.module !== 'pip_overlay' || !step.config || !Array.isArray((step.config as any).overlays)) return step;
    const overlays = (step.config as any).overlays.map((overlay: any) => {
      if (!overlay || typeof overlay !== 'object') return overlay;
      const v = typeof overlay.video_path === 'string' ? overlay.video_path.trim() : '';
      let nextOverlay = overlay;
      if (firstPipVideo && (!v || v === 'attachment' || v === '附件' || !/^(\/uploads\/|file:\/\/|https?:\/\/|\/)/.test(v))) {
        nextOverlay = { ...nextOverlay, video_path: firstPipVideo.url };
      }
      if (nextOverlay.person_matting) {
        nextOverlay = { ...nextOverlay, volume: 0 };
        const position = typeof nextOverlay.position === 'string' ? nextOverlay.position : '';
        if (['bottom_left', 'bottom_right'].includes(position) && typeof nextOverlay.width_ratio === 'number' && nextOverlay.width_ratio >= 0.55) {
          const start = typeof nextOverlay.start === 'number' ? nextOverlay.start : 0;
          const end = typeof nextOverlay.end === 'number' ? nextOverlay.end : undefined;
          avoidRegions.push({ start, ...(end !== undefined ? { end } : {}), position_ratio: 0.5 });
        }
      }
      return nextOverlay;
    });
    return { ...step, config: { ...step.config, overlays } };
  });
  if (!avoidRegions.length) return hydrated;
  return hydrated.map((step) => (
    step.module === 'subtitle' && step.config
      ? { ...step, config: { ...step.config, avoid_regions: [...(((step.config as any).avoid_regions || []) as any[]), ...avoidRegions] } }
      : step
  ));
}

function extractJson(s: string): any {
  const cleaned = s.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
}

function selectedContext(selected: SelectedAsset[]): string {
  if (!selected.length) return '【用户当前选中的素材】（空——用户尚未勾选任何素材）';
  const lines = selected.map((s, i) =>
    `[${i + 1}] id=${s.id} 类型=${isVideoAsset(s) ? '视频' : s.kind === 'image' ? '图片' : s.kind} 描述=「${(s.prompt || '（无）').slice(0, 80)}」`);
  return `【用户当前选中的素材】共 ${selected.length} 个：\n${lines.join('\n')}`;
}

export interface EditAttachment { url: string; label?: string; type?: string; role?: 'cta' | 'attachment' | string }

function attachmentsContext(att: EditAttachment[]): string {
  if (!att.length) return '';
  const lines = att.map((a, i) => `[素材${i + 1}] 类型=${a.type === 'video' ? '视频' : a.type === 'audio' ? '音频' : '图片'}${a.role ? ` 用途=${a.role}` : ''} url=${a.url} 名称=「${(a.label || '').slice(0, 40)}」`);
  return `【用户上传的剪辑附加素材】共 ${att.length} 个,按用户口语判断用途,把对应 url 一字不漏写进 edit_request:\n${lines.join('\n')}\n`
    + '用途:「换CTA/换落地页/结尾拼XX」→ 写"结尾拼这个落地页 <url>";「加这个BGM/背景音乐/音效」→ 写"加这个BGM <url>";'
    + '「把A词换成B词/声音替换/词替换」→ 写"把A替换成B"; 只有用户明确说参考音频/声音克隆且附件是音频时,才写"用这个做声音替换的参考音频 <url>";'
    + '「这个做画中画/叠加」→ 写"用这个做画中画 <url>";「插这个空镜/B-roll」→ 写"插这个空镜 <url>";'
    + '「用这个贴纸」→ 写"用这个贴纸 <url>";「用这个声音换配音」→ 写"用这个声音换配音 <url>"。url 原样填,不要编造。';
}

export const __testDirectEditRequest = directEditRequest;
export const __testHydrateEditSteps = hydrateEditSteps;

export async function runAgent(history: ChatMessage[], selected: SelectedAsset[] = [], attachments: EditAttachment[] = []): Promise<AgentResult> {
  const lastContent = [...history].reverse().find((m) => m.role === 'user')?.content;
  const lastUser = typeof lastContent === 'string' ? lastContent.trim() : '';
  const firstVideo = selected.find(isVideoAsset);
  if (firstVideo && lastUser && EDIT_INTENT_RE.test(lastUser)) {
    const engine = await planEditViaEngine(directEditRequest(lastUser, attachments));
    if (engine.ok && engine.steps.length) {
      return {
        reply: engine.reply || '好，已识别剪辑意图，确认即剪',
        plan: { kind: 'edit', source_id: firstVideo.id, steps: hydrateEditSteps(engine.steps, attachments) },
      };
    }
    if (engine.errors.length) {
      return { reply: `这个剪辑暂时做不了：${engine.errors.join('；')}`, plan: null };
    }
  }

  const model = process.env.AGENT_MODEL || 'claude-sonnet-4-6';
  const attCtx = attachmentsContext(attachments);
  const messages: ChatMessage[] = [
    { role: 'system', content: buildSys() },
    { role: 'system', content: selectedContext(selected) },
    ...(attCtx ? [{ role: 'system' as const, content: attCtx }] : []),
    ...history.slice(-12),
  ];
  const raw = await chatCompletion(messages, model, { temperature: 0.35, max_tokens: 4000 });
  const j = extractJson(raw);
  if (!j || typeof j.reply !== 'string') {
    // 截断/夹 markdown 时,至少抠出 reply 文案,别把半截 ```json 原文丢给用户
    const m = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    const reply = m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, ' ') : '（我没太理解，能再说具体点吗？）';
    return { reply: reply.slice(0, 500), plan: null };
  }

  let reply: string = j.reply;
  let plan: AgentPlan | null = null;

  if (j.plan && j.plan.kind === 'edit') {
    // source_id 必须落在选中集合里;LLM 给错就回退到第一个选中视频
    const validIds = new Set(selected.filter(isVideoAsset).map((s) => s.id));
    let sid = typeof j.plan.source_id === 'string' && validIds.has(j.plan.source_id) ? j.plan.source_id : undefined;
    if (!sid) sid = selected.find(isVideoAsset)?.id;
    const editRequest = typeof j.plan.edit_request === 'string' ? j.plan.edit_request.trim() : '';

    if (sid && editRequest) {
      // 大白话 → 编辑单：唯一真相在服务端引擎（direct-module planner）。
      const engine = await planEditViaEngine(editRequest);
      if (engine.ok && engine.steps.length) {
        plan = { kind: 'edit', source_id: sid, steps: engine.steps };
        // 保留前端 ≤30字 简短 reply;引擎 reply 仅在前端没给时兜底。
        if (!reply && engine.reply) reply = engine.reply;
      } else {
        // 规划失败/做不了：surface 引擎给的可执行原因，不出空编辑单。
        plan = null;
        reply = engine.errors.length ? `这个剪辑暂时做不了：${engine.errors.join('；')}` : (reply || '没识别出可执行的剪辑操作，换个说法再试？');
      }
    } else {
      // 缺源视频或意图不清 → 需澄清
      plan = null;
    }
  } else if (j.plan && (j.plan.kind === 'image' || j.plan.kind === 'video')) {
    const isVid = j.plan.kind === 'video';
    plan = {
      kind: j.plan.kind,
      mode: typeof j.plan.mode === 'string' ? j.plan.mode : (isVid ? 't2v' : 't2i'),
      model: typeof j.plan.model === 'string' ? j.plan.model : (isVid ? 'doubao-seedance-2-0-fast-260128' : 'gpt-image-2'),
      prompt: typeof j.plan.prompt === 'string' ? j.plan.prompt : '',
      ratio: typeof j.plan.ratio === 'string' ? j.plan.ratio : (isVid ? '16:9' : undefined),
      duration: Number.isFinite(j.plan.duration) ? Math.max(4, Math.min(15, Math.round(j.plan.duration))) : (isVid ? 5 : undefined),
      resolution: typeof j.plan.resolution === 'string' ? j.plan.resolution : (isVid ? '720p' : undefined),
      size: typeof j.plan.size === 'string' ? j.plan.size : (isVid ? undefined : '1024x1024'),
    };
  }

  return { reply, plan };
}
