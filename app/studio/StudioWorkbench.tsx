'use client';

// 剧本工作台 — 真实现:流式对话 agent 生成 + 实时对话编辑 + 存 kv_scripts.
//
// agent(/api/studio/chat/stream)每次回复含一个 ```json fence```(全量变体);
// 客户端解析 fence → 渲染结构化卡片,prose 进对话流。生成与编辑是同一个对话:
//   - 「⚡ 生成剧本」= 把配置组织成首条消息发出
//   - 之后在对话框里说「变体A开头换数字钩子 / CTA再强」= 实时编辑同一套变体
// 「💾 存库」把当前变体集合写入 kv_scripts;右栏剧本库从 kv_scripts 拉取。

import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import ChatHistoryDrawer from '@/components/ChatHistoryDrawer';
import {
  HOOK_LABELS, HOOK_KEYS,
  FILMING_LABELS, FILMING_KEYS, PACKAGING_LABELS, PACKAGING_KEYS,
  STRUCTURE_LABELS, STRUCTURE_KEYS, SELLPOINT_LABELS, SELLPOINT_KEYS,
  FORMAT_LABELS, FORMAT_KEYS,
  SCRIPT_PRESETS, TOPIC_GROUPS,
  type AppKey, type HookKey, type ToneKey, type ScriptVariant,
  type FilmingKey, type PackagingKey, type StructureKey, type SellpointKey, type FormatKey,
  type ScriptPreset, type TopicGroup,
} from '@/lib/studio/types';

// localStorage key shared with other chat panels. See AgentClient.tsx.
const LS_KEY = 'vibix:chat:active:studio';

type ChatMsg = { role: 'user' | 'assistant'; content: string };
type LibItem = { _id: string; topic: string; app: AppKey; duration: number; genres: HookKey[]; variants: ScriptVariant[]; created_at: string; created_by?: string };

/**
 * Reference attachment — kept matching the shape `app/api/studio/chat/stream`
 * accepts (sanitizeAttachments). When the user sends a chat turn we POST
 * `attachments: ReferenceAttachment[]` alongside `message` + `history`; the
 * server prepends them as a markdown preamble before the user's message.
 *
 * Phase 1 supports: text (paste / .txt / .md / .html file read in-browser)
 * and url (server fetches + strips HTML). Phase 2 will add pdf/docx file
 * extraction (needs `pdf-parse` + `mammoth` deps on the server side); for
 * now PDFs / DOCX get rejected in handleFiles with a "先转 txt 再上" hint.
 */
type ReferenceAttachment = {
  kind: 'text' | 'url' | 'video-transcript' | 'pdf-text' | 'docx-text';
  name: string;
  text?: string;
  url?: string;
  /** Approximate byte size for the chip badge (`12.4 KB` etc). UI-only. */
  sizeHint?: number;
};

const TONES: { key: ToneKey; label: string }[] = [
  { key: 'urgent', label: '紧迫' }, { key: 'suspense', label: '悬念' },
  { key: 'direct', label: '直给' }, { key: 'empathy', label: '共情' }, { key: 'contrast', label: '反差' },
];

// 聊天 placeholder 轮换 — 给用户实例化的编辑指令灵感,不只一个抽象提示。
const CHAT_PLACEHOLDERS = [
  '如:"变体 A 开头换数字钩子"',
  '如:"CTA 再强一点,带紧迫感"',
  '如:"变体 B 改成双人问答公式"',
  '如:"全部变体的 proof 段强推天气预警卖点"',
  '如:"基于上面 URL 的内容再生成一版"',
];

/**
 * Parse agent output into ScriptVariant[]. Strategy:
 *   1. Prefer ```json fenced block (canonical per system-prompt contract)
 *   2. Fallback: scan for any bare {"variants":[...]} JSON object (covers
 *      cases where agent forgets the fence under long context — see 2026-06-02
 *      "尚无变体" silent-failure bug where v15-v17 were emitted bare).
 *   3. Fallback²: scan for any bare [...] array of {hook,impact,proof,cta}.
 * Returns null only if no usable JSON is found anywhere in the text.
 */
function parseVariants(text: string): ScriptVariant[] | null {
  // Try fenced first.
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)];
  for (let i = fences.length - 1; i >= 0; i--) {
    const got = tryParseVariantsBlob(fences[i][1].trim());
    if (got) return got;
  }
  // Bare {"variants":...}: greedy outer braces match, then JSON.parse balanced.
  const bareObj = extractBalancedJSON(text, /\{\s*"variants"\s*:/);
  if (bareObj) {
    const got = tryParseVariantsBlob(bareObj);
    if (got) return got;
  }
  // Bare [{...}, {...}] array of variant-shaped objects (agent skipped wrapper).
  const bareArr = extractBalancedJSON(text, /\[\s*\{\s*"(?:id|genre|hook)"\s*:/);
  if (bareArr) {
    try {
      const arr = JSON.parse(bareArr);
      if (Array.isArray(arr)) return normalizeVariants(arr);
    } catch { /* drop */ }
  }
  return null;
}

function tryParseVariantsBlob(blob: string): ScriptVariant[] | null {
  try {
    const obj = JSON.parse(blob);
    const arr = Array.isArray(obj?.variants) ? obj.variants : Array.isArray(obj) ? obj : null;
    if (!arr) return null;
    return normalizeVariants(arr);
  } catch { return null; }
}

function normalizeVariants(arr: any[]): ScriptVariant[] {
  return arr.map((v: any, i: number): ScriptVariant => {
    const filming: FilmingKey | undefined =
      (FILMING_KEYS as readonly string[]).includes(v?.filming) ? v.filming : undefined;
    const packaging: PackagingKey | undefined =
      (PACKAGING_KEYS as readonly string[]).includes(v?.packaging) ? v.packaging : undefined;
    const structure: StructureKey | undefined =
      (STRUCTURE_KEYS as readonly string[]).includes(v?.structure) ? v.structure : undefined;
    const sellpoint: SellpointKey | undefined =
      (SELLPOINT_KEYS as readonly string[]).includes(v?.sellpoint) ? v.sellpoint : undefined;
    const format: FormatKey | undefined =
      (FORMAT_KEYS as readonly string[]).includes(v?.format) ? v.format : undefined;
    return {
      id: String(v?.id || `v${i + 1}`),
      genre: (HOOK_KEYS as readonly string[]).includes(v?.genre) ? v.genre : 'breaking',
      badge: v?.badge ? String(v.badge) : undefined,
      hook: String(v?.hook || ''),
      impact: String(v?.impact || ''),
      proof: String(v?.proof || ''),
      cta: String(v?.cta || ''),
      ...(v?.hook_zh ? { hook_zh: String(v.hook_zh) } : {}),
      ...(v?.impact_zh ? { impact_zh: String(v.impact_zh) } : {}),
      ...(v?.proof_zh ? { proof_zh: String(v.proof_zh) } : {}),
      ...(v?.cta_zh ? { cta_zh: String(v.cta_zh) } : {}),
      ...(v?.emotion_arc ? { emotion_arc: String(v.emotion_arc) } : {}),
      shots: Number.isFinite(v?.shots) ? v.shots : 6,
      ...(filming ? { filming } : {}),
      ...(packaging ? { packaging } : {}),
      ...(structure ? { structure } : {}),
      ...(sellpoint ? { sellpoint } : {}),
      ...(format ? { format } : {}),
    };
  });
}

/**
 * Find a balanced-brace JSON substring starting from the position of a
 * regex match. Handles nested braces/brackets and string literals (so
 * `"hook":"contains } brace"` doesn't break parsing). Returns the JSON
 * substring or null if no balanced match.
 */
function extractBalancedJSON(text: string, startRe: RegExp): string | null {
  const m = text.match(startRe);
  if (!m || m.index === undefined) return null;
  const open = text[m.index];
  const close = open === '{' ? '}' : open === '[' ? ']' : null;
  if (!close) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = m.index; i < text.length; i++) {
    const c = text[i];
    if (esc) { esc = false; continue; }
    if (c === '\\' && inStr) { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return text.slice(m.index, i + 1);
    }
  }
  return null;
}

// 去掉 json fence + bare {"variants":...} 块,只留 prose 给对话气泡
function stripFences(text: string): string {
  let out = text.replace(/```(?:json)?[\s\S]*?```/g, '').trim();
  // Also strip bare {"variants":[...]} if it leaked into the prose.
  const bare = extractBalancedJSON(out, /\{\s*"variants"\s*:/);
  if (bare) out = out.replace(bare, '').trim();
  return out;
}

export default function StudioWorkbench({ isAdmin, onGoCreate }: { isAdmin: boolean; onGoCreate?: () => void }) {
  // 配置
  const [topic, setTopic] = useState('');
  const [genres, setGenres] = useState<Set<HookKey>>(new Set(['weather']));
  const [app, setApp] = useState<AppKey>('newsbreak');
  const [duration, setDuration] = useState(30);
  const [count, setCount] = useState(3);
  const [tone, setTone] = useState<ToneKey>('urgent');
  // v2026-05-28 · 视频分类.docx 6 维补全 — 出镜方式 + 视觉包装。
  // 默认 undefined,agent 自行决定。点 preset 会一次性设全部 5 字段
  // (genre/tone/filming/packaging + 主题建议)。"高级"展开里可手动调。
  const [filming, setFilming] = useState<FilmingKey | undefined>(undefined);
  const [packaging, setPackaging] = useState<PackagingKey | undefined>(undefined);
  const [structure, setStructure] = useState<StructureKey | undefined>(undefined);
  const [sellpoint, setSellpoint] = useState<SellpointKey | undefined>(undefined);
  const [format, setFormat] = useState<FormatKey | undefined>(undefined);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  // 自由「卖点 / 提示词补充」— 自定义题材(如油价/gas price)预设套不上时,在这写卖点/角度。
  const [extraPrompt, setExtraPrompt] = useState('');
  // 主题快选 — 当前展开的题材组 (维度一 7 类) + 已应用的子主题。
  // 点子主题 chip = 一键填满 6 维(题材组 default),解决"主题不联动钩子"摩擦。
  const [activeTopicGroup, setActiveTopicGroup] = useState<string>(TOPIC_GROUPS[1].id); // 默认天气组
  // chat placeholder 轮换索引(每 4 秒滚动)
  const [chatPlaceholderIdx, setChatPlaceholderIdx] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setChatPlaceholderIdx(i => (i + 1) % CHAT_PLACEHOLDERS.length), 4000);
    return () => clearInterval(t);
  }, []);

  // 对话 + 结果
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [streaming, setStreaming] = useState('');     // 当前流式 assistant 文本
  const [busy, setBusy] = useState(false);
  // v2026-06-02 — sessionId persisted in localStorage + listed in 📜 history drawer.
  // Server SSE emits `session` event on first turn, we capture it here for resume.
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // v2026-05-28 · 👥 授权 modal — admin only,把自己的剧本+对话历史授权给其他 user
  const [grantOpen, setGrantOpen] = useState(false);

  // Restore on mount.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LS_KEY);
      if (saved) setSessionId(saved);
    } catch { /* no-op */ }
  }, []);
  // Persist when sessionId changes.
  useEffect(() => {
    try {
      if (sessionId) localStorage.setItem(LS_KEY, sessionId);
      else localStorage.removeItem(LS_KEY);
    } catch { /* no-op */ }
  }, [sessionId]);
  // v2026-05-28 — auto-restore messages from mongo when reloading a tab that
  // had an active session in localStorage. Without this, sessionId came back
  // but messages stayed [], so users saw a blank chat and thought "history
  // was lost". Now: fetch full session detail once on mount when sessionId is
  // present and messages still empty; if 404 (session was lost to a previous
  // mongo write fail), clear localStorage + surface a friendly hint.
  useEffect(() => {
    if (!sessionId || messages.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}?app=studio`, { cache: 'no-store' });
        if (cancelled) return;
        if (r.status === 404) {
          // Session was lost (mongo write failed during a tunnel hiccup, etc.).
          // Clear stale localStorage so the user starts fresh next reload.
          localStorage.removeItem(LS_KEY);
          setSessionId(null);
          setErr('上次的对话没找到(可能在网络抖动期间没存进数据库),已为你开始新对话。');
          return;
        }
        if (!r.ok) return;  // silent; not blocking startup
        const data = await r.json();
        if (Array.isArray(data?.messages) && data.messages.length > 0) {
          const restored: ChatMsg[] = data.messages.map((m: any) => ({
            role: m.role === 'user' ? 'user' : 'assistant',
            content: String(m.content || ''),
          }));
          setMessages(restored);
          // Restore variants from the last assistant message's JSON fence.
          const lastAssistant = [...restored].reverse().find(m => m.role === 'assistant');
          if (lastAssistant) {
            const parsed = parseVariants(lastAssistant.content);
            if (parsed && parsed.length) setVariants(parsed);
          }
        }
      } catch { /* network glitch — let user start fresh */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
  const [variants, setVariants] = useState<ScriptVariant[]>([]);
  const [edit, setEdit] = useState('');
  const [err, setErr] = useState<string | null>(null);

  // 剧本库
  const [library, setLibrary] = useState<LibItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedTip, setSavedTip] = useState(false);

  // 参考素材附件 — text paste / URL paste / file upload。
  // 累积型:每次发送后**不会自动清空**,因为用户可能基于同一组参考迭代多轮。
  // 提供单条 ×删除 + 顶部"清空全部"按钮。
  const [attachments, setAttachments] = useState<ReferenceAttachment[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);  // 折叠面板默认收起
  const [pendingText, setPendingText] = useState('');   // text paste textarea
  const [pendingUrl, setPendingUrl] = useState('');     // URL input
  const [attachErr, setAttachErr] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  function addAttachment(att: ReferenceAttachment) {
    setAttachments(prev => [...prev, att]);
    setAttachErr(null);
    // CRITICAL: auto-expand the attachment dock so the user sees the chip
    // appear immediately. Otherwise dock stays collapsed and drop-and-drop /
    // paperclip click feels like "nothing happened".
    setAttachOpen(true);
  }
  function removeAttachment(i: number) {
    setAttachments(prev => prev.filter((_, idx) => idx !== i));
  }
  function clearAttachments() {
    setAttachments([]);
  }
  function addTextAttachment() {
    const t = pendingText.trim();
    if (!t) return;
    addAttachment({
      kind: 'text',
      name: `paste-${attachments.length + 1}.txt`,
      text: t.slice(0, 200_000),
      sizeHint: t.length,
    });
    setPendingText('');
  }
  function addUrlAttachment() {
    const u = pendingUrl.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) {
      setAttachErr('URL 必须以 http:// 或 https:// 开头');
      return;
    }
    let host = u;
    try { host = new URL(u).hostname; } catch { /* keep raw */ }
    addAttachment({ kind: 'url', name: host, url: u });
    setPendingUrl('');
  }
  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setAttachErr(null);
    // Auto-expand dock the moment file activity starts — even if every file
    // ends up rejected (PDF/Video etc), the user needs to see the error
    // reason which lives inside the dock.
    setAttachOpen(true);
    for (const f of Array.from(files)) {
      const name = f.name;
      const lower = name.toLowerCase();
      const isText = /\.(txt|md|markdown|html?|json|csv|tsv|log|srt|vtt)$/i.test(lower)
        || f.type.startsWith('text/');
      const isPdf = lower.endsWith('.pdf') || f.type === 'application/pdf';
      const isDocx = lower.endsWith('.docx') || f.type.includes('officedocument.wordprocessingml');
      const isVideo = f.type.startsWith('video/');
      if (isText) {
        if (f.size > 1_000_000) {
          setAttachErr(`文件过大 (${(f.size / 1024).toFixed(0)}KB > 1MB):${name}`);
          continue;
        }
        try {
          const text = await f.text();
          addAttachment({
            kind: 'text',
            name,
            text: text.slice(0, 200_000),
            sizeHint: text.length,
          });
        } catch (e: any) {
          setAttachErr(`读取失败 ${name}: ${e?.message || String(e)}`);
        }
      } else if (isPdf || isDocx) {
        // Phase 2 (v2026-06-02): PDF/DOCX 走后端 `/api/studio/upload-reference`
        // — 服务端 pdf-parse / mammoth 提取纯文本,返回后跟 .txt 上传走同一条
        // attachment 路径。10MB 上限,失败给 friendly 提示。
        if (f.size > 10 * 1024 * 1024) {
          setAttachErr(`${isPdf ? 'PDF' : 'Word'} 文件过大: ${(f.size / 1024 / 1024).toFixed(1)}MB > 10MB`);
          continue;
        }
        // Optimistic chip — 让用户立刻看到 "正在解析" 的反馈而不是傻等。
        const placeholderName = `${name}  (解析中…)`;
        addAttachment({
          kind: isPdf ? 'pdf-text' : 'docx-text',
          name: placeholderName,
          text: '(等待服务端解析…)',
          sizeHint: f.size,
        });
        try {
          const fd = new FormData();
          fd.append('file', f);
          const r = await fetch('/api/studio/upload-reference', {
            method: 'POST',
            body: fd,
            // Don't set content-type — let browser fill multipart boundary.
          });
          const data = await r.json().catch(() => ({}));
          if (!r.ok || !data?.ok) {
            // Remove the placeholder + surface the error.
            setAttachments(prev => prev.filter(a => a.name !== placeholderName));
            const errMsg = data?.error || `HTTP ${r.status}`;
            const hint = data?.hint ? ` 提示: ${data.hint}` : '';
            setAttachErr(`${isPdf ? 'PDF' : 'Word'} 解析失败 (${name}): ${errMsg}.${hint}`);
            continue;
          }
          // Replace placeholder with real parsed attachment.
          const trunc = data.truncated ? ' (截断到 200KB)' : '';
          setAttachments(prev => prev.map(a => a.name === placeholderName
            ? {
                kind: data.kind || (isPdf ? 'pdf-text' : 'docx-text'),
                name: `${name}${trunc}`,
                text: data.text,
                sizeHint: data.bytes_extracted,
              }
            : a,
          ));
        } catch (e: any) {
          setAttachments(prev => prev.filter(a => a.name !== placeholderName));
          setAttachErr(`${isPdf ? 'PDF' : 'Word'} 上传失败 (${name}): ${e?.message || String(e)}`);
        }
      } else if (isVideo) {
        setAttachErr(
          `视频文件 (${name}) 需先转录成文本。建议: 用 \`funasr-transcribe\` skill 跑出 .txt 后再上传。` +
          '后续 Phase 2 会接通"视频→直接转录"的服务端管线。',
        );
      } else {
        setAttachErr(`暂不支持的文件类型: ${name} (mime=${f.type || '未知'}). 仅支持 .txt/.md/.html/.json/.csv/.srt/.vtt`);
      }
    }
    // Reset the input so选同一个文件两次也能触发 onChange.
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const abortRef = useRef<AbortController | null>(null);
  const selectedGenres = useMemo(() => [...genres], [genres]);

  const loadLibrary = useCallback(async () => {
    try {
      const r = await fetch('/api/studio/scripts', { cache: 'no-store' });
      if (r.ok) { const d = await r.json(); setLibrary(Array.isArray(d?.items) ? d.items : []); }
    } catch { /* non-fatal */ }
  }, []);
  useEffect(() => { loadLibrary(); }, [loadLibrary]);
  useEffect(() => () => abortRef.current?.abort(), []);

  // v2026-05-28: 来自 /studio/library 的 ?load=<id> 深链接 — 找到对应剧本秒载入
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const loadId = params.get('load');
    if (!loadId || library.length === 0) return;
    const target = library.find(it => it._id === loadId);
    if (target) {
      loadFromLibrary(target);
      // 清掉 query 避免下次 mount 又触发
      window.history.replaceState({}, '', '/studio');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library]);

  // Auto-scroll chat panel to bottom when new messages stream in. We keep
  // an internal ref the panel writes to; this effect just nudges it once
  // per content change. Smooth scroll matches /agent-poc behavior.
  useEffect(() => {
    chatScrollRef.current?.scrollTo({ top: chatScrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, streaming]);

  function toggleGenre(k: HookKey) {
    setGenres(prev => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });
    setActivePreset(null);  // 手动改 genre = 偏离 preset
  }

  /**
   * 应用一个 preset 配方 — 一次性设 7 个字段:topic 建议 + genre + tone +
   * filming + packaging + structure + sellpoint。
   * 这是 80% 用例的"一键起飞",高级模式才需要手动调单独维度。
   */
  function applyPreset(p: ScriptPreset) {
    if (!topic.trim() && p.topicSuggest) setTopic(p.topicSuggest);
    setGenres(new Set([p.genre]));
    setTone(p.tone);
    setFilming(p.filming);
    setPackaging(p.packaging);
    setStructure(p.structure);
    setSellpoint(p.sellpoint);
    setActivePreset(p.id);
  }

  /**
   * 应用一个 topic group 的子主题(维度一 7 类 → 子主题)。
   * 同时设 topic + group 默认的 6 维(hook/tone/filming/packaging/structure/sellpoint)。
   * 这是"主题不联动钩子"摩擦的修复。
   */
  function applyTopicChip(g: TopicGroup, topicText: string) {
    setTopic(topicText);
    setGenres(new Set([g.hookDefault]));
    setTone(g.toneDefault);
    setFilming(g.filmingDefault);
    setPackaging(g.packagingDefault);
    setStructure(g.structureDefault);
    setSellpoint(g.sellpointDefault);
    setActivePreset(null);  // 子主题来自维度一,不是 preset
  }

  function clearPreset() {
    setFilming(undefined);
    setPackaging(undefined);
    setStructure(undefined);
    setSellpoint(undefined);
    setFormat(undefined);
    setActivePreset(null);
  }

  function composeGenerateMessage(): string {
    const labels = selectedGenres.map(g => `${HOOK_LABELS[g].icon}${HOOK_LABELS[g].label}`).join('、');
    const appName = app === 'newsbreak' ? 'NewsBreak' : 'local-all';
    const toneLabel = TONES.find(t => t.key === tone)?.label || tone;
    const parts: string[] = [
      `生成 ${count} 个投流钩子剧本变体。`,
      `主题:${topic.trim() || '(围绕所选 hook 自由发挥本地信息钩)'}`,
      `hook 原型:${labels}`,
      `目标 app:${appName}`,
      `时长:正文 ${duration}s+CTA`,
      `语气:${toneLabel}`,
    ];
    if (structure) {
      const s = STRUCTURE_LABELS[structure];
      parts.push(`默认叙事公式 structure=${structure}(${s.icon} ${s.label} · ${s.formula})`);
    }
    if (sellpoint) {
      const sp = SELLPOINT_LABELS[sellpoint];
      parts.push(`默认营销卖点 sellpoint=${sellpoint}(${sp.icon} ${sp.label}) — proof 必须紧扣`);
    }
    if (filming) {
      const f = FILMING_LABELS[filming];
      parts.push(`默认出镜 filming=${filming}(${f.icon} ${f.label})`);
    }
    if (packaging) {
      const p = PACKAGING_LABELS[packaging];
      parts.push(`默认包装 packaging=${packaging}(${p.icon} ${p.label})`);
    }
    if (format) {
      const fm = FORMAT_LABELS[format];
      const shotHint = format === 'talking-head' ? '2-8 镜真人 direct-to-camera' : '18-23 镜纯 AI 电影感快切、无真人出镜';
      parts.push(`体裁 format=${format}(${fm.icon} ${fm.label}) — 头号 fork:${shotHint};AI 生成画面零字幕,文案走 VO`);
    }
    if (extraPrompt.trim()) {
      // 自由卖点/提示词 — 自定义题材(如油价)预设卖点套不上时,用户在这写真实卖点/角度。
      parts.push(`卖点/补充提示词(用户自填,必须紧扣):${extraPrompt.trim()}`);
    }
    parts.push('每条变体必须输出 genre+structure+sellpoint+filming+packaging 全 5 字段(可在默认基础上微调)' + (format ? `,并回填 format=${format}` : ''));
    return parts.join(';') + '。';
  }

  // 发一轮(生成 or 编辑)。
  // v2026-05-28 · 返回值改成 Promise<ScriptVariant[] | null>:
  //   - 不为 null = 解析到变体(也已经 setVariants);
  //   - null = agent 没输出 ScriptVariant 格式 / 整轮失败。
  // 这样 saveToLibrary 可以 await 它,然后立即拿到结果决定是否真存,
  // 不靠 React state 异步刷新(state 在 await 后还没更新会拿到旧值)。
  async function runTurn(userText: string): Promise<ScriptVariant[] | null> {
    if (busy) return null;
    setErr(null);
    const history = messages.slice();        // 本轮之前的历史
    const nextMsgs: ChatMsg[] = [...history, { role: 'user', content: userText }];
    setMessages(nextMsgs);
    setBusy(true);
    setStreaming('');
    const ac = new AbortController();
    abortRef.current = ac;

    // Snapshot attachments at send time so the user can keep editing the
    // attachment list while the turn streams. Server-side sanitize will drop
    // anything malformed.
    const turnAttachments = attachments.map(a => ({
      kind: a.kind,
      name: a.name,
      ...(a.text !== undefined ? { text: a.text } : {}),
      ...(a.url !== undefined ? { url: a.url } : {}),
    }));

    let acc = '';
    try {
      const resp = await fetch('/api/studio/chat/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          message: userText,
          history,
          attachments: turnAttachments,
          ...(sessionId ? { session_id: sessionId } : {}),
        }),
        signal: ac.signal,
      });
      if (!resp.ok || !resp.body) {
        const t = await resp.text().catch(() => '');
        throw new Error(`${resp.status} ${t.slice(0, 200)}`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() || '';
        for (const f of frames) {
          const ev = parseFrame(f);
          if (!ev) continue;
          if (ev.type === 'session' && typeof ev.session_id === 'string') {
            // Server echoed the canonical session_id (new uuid OR the one we
            // sent back). Persist so reload picks up the same conversation.
            setSessionId(ev.session_id);
          }
          else if (ev.type === 'token') { acc += ev.text; setStreaming(stripFences(acc)); }
          else if (ev.type === 'error') { throw new Error(ev.message || 'agent error'); }
        }
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        const msg = e?.message || String(e);
        setErr(msg);
        // CRITICAL: also append a visible error bubble in the chat thread.
        // The top-of-page rose banner is too easy to miss → users thought
        // the agent went silent (the "(无输出)" silent failure mode).
        setMessages(m => [...m, {
          role: 'assistant',
          content: `⚠ 出错了: ${msg}\n\n` +
            `可能的原因:\n` +
            `- 服务端 mongo 连接抖动 (SSH tunnel 间歇性断开 — 通常重试一次就好)\n` +
            `- 输入 + 附件长度超过上下文窗口 (单条 attachment 上限 200KB,总 800KB)\n` +
            `- agent 触发了内容安全策略 (政治/色情/暴力/平台政策禁的话)\n` +
            `- API 配额日上限 (UTC 0 点重置)\n\n` +
            `**重试一遍**或 **简化输入**通常能解决。还不行就告诉 Kevin。`,
        }]);
      }
    } finally {
      // 落定:解析变体 + 把 assistant 回复进对话.
      // CRITICAL:history 里存**全量 acc(含 json fence)**,这样下一轮对话编辑时
      // agent 能看到当前变体的结构化内容,才能精准改"变体A的CTA"。显示时才 stripFences.
      const parsed = parseVariants(acc);
      if (parsed && parsed.length) setVariants(parsed);
      // 只在真有内容时 push assistant bubble。catch 分支已经 push 了错误 bubble,
      // 不要在 acc 空+无 error 时再 push "(无输出)" — 那是当年的伪静默症状根源。
      if (acc.trim()) {
        setMessages(m => [...m, { role: 'assistant', content: acc }]);
      } else if (parsed && parsed.length) {
        setMessages(m => [...m, { role: 'assistant', content: `已更新 ${parsed.length} 个变体(见上方卡片)` }]);
      }

      // v2026-05-28 · agent 跑偏诊断:
      // agent 输出了内容,但 parseVariants 解析不到剧本 → 大概率是 agent 误解了
      // 任务(常见:用户传了 PRD,agent 输出 PRD shape JSON 而不是 ScriptVariant)。
      // 显式提示用户,而不是默默"尚无变体"让用户困惑(踩过 2026-06-02 silent
      // failure 的坑)。包含 1 键重发按钮,触发明确的"转剧本"指令。
      if (acc.trim() && (!parsed || parsed.length === 0)) {
        const hasAnyJson = /```|^\s*[\[\{]/m.test(acc);
        const hint = hasAnyJson
          ? `⚠ **AI 这轮没识别到剧本变体** —— 输出里有 JSON,但 schema 不对(可能 agent 把附件当成 PRD/产品规划,echo 了人家的字段而不是转成剧本)。\n\n点下方 **🔄 让 AI 转成剧本格式** 强制要求按 ScriptVariant 输出。`
          : `ℹ AI 这轮只给了文字说明,没产出新剧本变体(可能在解释/分析)。如果你想要变体,点 **🔄 让 AI 转成剧本格式**。`;
        setErr(hint);
      } else if (parsed && parsed.length > 0) {
        // 解析成功,清掉旧的提示
        setErr(null);
      }

      setStreaming('');
      setBusy(false);
      abortRef.current = null;
      return parsed && parsed.length ? parsed : null;
    }
  }

  // 把"agent 跑偏"的提示按钮 → 重发一个明确指令,逼 agent 输出 ScriptVariant
  function nudgeAgentToScript() {
    runTurn(
      '请基于刚才你的输出和上面的所有上下文(包括我传的附件),' +
      '产出 ScriptVariant JSON 剧本变体。\n\n' +
      '严格按 system prompt 输出契约:' +
      '```json {"variants":[{"id":"v1","genre":"...","hook":"...","impact":"...","proof":"...","cta":"...","emotion_arc":"焦虑→好奇→安心→行动","shots":6,"structure":"...","sellpoint":"...","filming":"...","packaging":"..."}, ...]} ```\n\n' +
      '禁止再输出 PRD 字段(function/p0_module/content_type/prd_anchor 等),把那些 PRD features 翻译成剧本钩子。'
    );
  }

  function generate() {
    if (selectedGenres.length === 0 || busy) return;
    runTurn(composeGenerateMessage());
  }
  function sendEdit() {
    const t = edit.trim();
    if (!t || busy) return;
    setEdit('');
    runTurn(t);
  }

  // 实际发 POST /api/studio/scripts 的内部逻辑,接 variants 数组保证拿到
  // 最新的(避免 React state await 异步刷新滞后)。返回 true = 存成功。
  async function postScript(variantsToSave: ScriptVariant[]): Promise<boolean> {
    setErr(null);
    try {
      const r = await fetch('/api/studio/scripts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          topic, app, duration, tone,
          genres: selectedGenres,
          variants: variantsToSave,
          model: 'claude-sonnet-4-6',
        }),
      });
      if (r.ok) {
        setSavedTip(true); setTimeout(() => setSavedTip(false), 1800);
        await loadLibrary();
        return true;
      }
      const d = await r.json().catch(() => ({}));
      setErr(`⚠ 存库失败 (${r.status}):${d?.error || '未知错误'}`);
      return false;
    } catch (e: any) {
      setErr(`⚠ 存库网络错误:${e?.message || String(e)}`);
      return false;
    }
  }

  /**
   * 一键保存(v2026-05-28 强化版 · 用户态度优先)。
   *
   * 流程:
   *   ① variants 已有 → 直接 POST(老路径,最快)
   *   ② variants 空 + chat 有内容 → 自动 nudge agent 转 ScriptVariant 格式
   *     → 等 LLM 返回 → 拿到 variants 再 POST(用户感知:一次点击)
   *   ③ variants 空 + chat 也空 → 友好提示"先生成或对话"(防止用户对空白存)
   *
   * 不再让用户为 agent 跑偏买单 — 用户点保存就把当前工作沉淀下来,
   * 让代码替用户多走一步,而不是把"为啥不能存"踢回给用户。
   */
  async function saveToLibrary() {
    if (saving || busy) return;
    setSaving(true);
    try {
      // ①最常见路径:直接存
      if (variants.length > 0) {
        await postScript(variants);
        return;
      }
      // ③用户没产出任何对话 = 真没东西存
      if (messages.length === 0) {
        setErr(
          'ℹ 当前还没有对话或剧本变体。\n\n' +
          '请先点 ⚡ 生成剧本,或者直接在 chat 区输入主题让 AI 写。',
        );
        return;
      }
      // ②自动救场:agent 跑偏过 → 主动 nudge → 拿到新 variants → 再存
      setErr('⏳ 当前没有标准 ScriptVariant 格式。正在让 AI 把对话内容转成剧本变体,然后自动保存…');
      const nudgePrompt =
        '请基于刚才你的输出和上面的所有上下文(包括我传的附件),' +
        '产出 ScriptVariant JSON 剧本变体,我现在要存到剧本库。\n\n' +
        '严格按 system prompt 输出契约:' +
        '```json {"variants":[{"id":"v1","genre":"...","hook":"...","impact":"...","proof":"...","cta":"...","emotion_arc":"焦虑→好奇→安心→行动","shots":6,"structure":"...","sellpoint":"...","filming":"...","packaging":"..."}, ...]} ```\n\n' +
        '禁止再输出 PRD 字段(function/p0_module/content_type/prd_anchor 等),把那些 PRD features 翻译成剧本钩子。';
      const rescued = await runTurn(nudgePrompt);
      if (!rescued || rescued.length === 0) {
        // nudge 后 agent 还是没产出 ScriptVariant — 已经在 runTurn finally 里
        // 设了 err,这里不重设,但加个保存维度的标注。
        setErr(prev => `${prev || ''}\n\n⚠ 自动转换没成功,这条没存进库。要么换个明确的指令(如"生成 3 个冰雹预警变体"),要么 ⚡ 重新生成剧本。`);
        return;
      }
      // nudge 成功 → 立即用 rescued variants POST(不靠 state 刷新)
      await postScript(rescued);
    } finally {
      setSaving(false);
    }
  }

  function loadFromLibrary(item: LibItem) {
    setVariants(item.variants);
    setTopic(item.topic);
    setApp(item.app);
    setDuration(item.duration);
    setGenres(new Set(item.genres.length ? item.genres : item.variants.map(v => v.genre)));
    // 从第一条变体里还原 6 维默认(老数据可能没有 → undefined)
    const first = item.variants[0];
    setFilming(first?.filming);
    setPackaging(first?.packaging);
    setStructure(first?.structure);
    setSellpoint(first?.sellpoint);
    setFormat(first?.format);
    setActivePreset(null);
    setMessages([{ role: 'assistant', content: `已载入剧本库:「${item.topic || '未命名'}」${item.variants.length} 个变体,可继续对话编辑。` }]);
  }

  const canGenerate = selectedGenres.length > 0 && !busy;
  const hasResult = variants.length > 0 || busy || messages.length > 0;

  return (
    <div className="gradient-bg min-h-screen">
      <div className="max-w-[1600px] mx-auto px-6 py-6">
        <div className="rounded-xl bg-gradient-to-r from-accent/10 via-accent/5 to-transparent border border-accent/15 px-5 py-4 mb-5 flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-lg font-semibold text-ink tracking-tight">🎬 剧本工作台</h1>
            <p className="text-xs text-ink-subtle mt-1">主题 × hook 原型 → 投流钩子剧本 · 实时对话编辑 · 存剧本库(NewsBreak / local-all)</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {/* /studio 创作 vs /studio/library 全表 tab */}
            <button onClick={() => (onGoCreate ? onGoCreate() : (location.href = '/'))} className="text-[11px] px-3 py-1 rounded-md bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted transition" title="去创作/生成(图片·视频)">
              ✨ 创作/生成
            </button>
            <span className="text-[11px] px-3 py-1 rounded-md bg-accent text-white border border-accent">⚡ 剧本 (当前)</span>
            <Link href="/studio/library" className="text-[11px] px-3 py-1 rounded-md bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted transition" title="去剧本库全表视图,看所有主题/卖点/剧本,inline 改字段">
              🗂 全表
            </Link>
            <button
              onClick={() => setHistoryOpen(true)}
              className="text-[11px] px-2.5 py-1 rounded-md bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted transition"
              title="翻看历史会话(mongodb 持久化,关 tab 重开也在)"
            >
              📜 历史
            </button>
            {isAdmin && (
              <button
                onClick={() => setGrantOpen(true)}
                className="text-[11px] px-2.5 py-1 rounded-md bg-surface-1 hover:bg-accent/10 hover:text-accent border border-hairline text-ink-muted transition"
                title="一键授权:把你名下所有剧本 + 剧本工作台对话历史,共享给指定 username (例如 aaa)。被授权人只读,不能改/删。"
              >
                👥 授权
              </button>
            )}
            {sessionId && (
              <button
                onClick={() => { setMessages([]); setSessionId(null); setVariants([]); }}
                className="text-[11px] px-2.5 py-1 rounded-md bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted transition"
                title="开始新对话(清空当前会话)"
              >
                ✨ 新对话
              </button>
            )}
            <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">● 接真生成 · claude-sonnet-4-6</span>
          </div>
        </div>

        {/* History drawer — mounted at root so backdrop overlays everything. */}
        <ChatHistoryDrawer
          app="studio"
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          currentSessionId={sessionId}
          onLoadSession={(id, msgs, _title) => {
            setSessionId(id);
            setMessages(msgs.map(m => ({ role: m.role, content: m.content })));
            // Try to parse the most recent json fence back into variants so the
            // UI cards reappear when re-opening an old session.
            const lastAssistant = [...msgs].reverse().find(m => m.role === 'assistant');
            if (lastAssistant) {
              const parsed = parseVariants(lastAssistant.content);
              if (parsed && parsed.length) setVariants(parsed);
              else setVariants([]);
            } else {
              setVariants([]);
            }
          }}
          onNewSession={() => { setMessages([]); setSessionId(null); setVariants([]); }}
        />

        {/* v2026-05-28 · 👥 授权 Modal */}
        {grantOpen && <GrantAccessModal onClose={() => setGrantOpen(false)} />}

        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr_260px] gap-5 items-start">
          {/* ① 配置区 */}
          <aside className="bg-surface-1 rounded-xl border border-hairline card-shadow p-4 space-y-4 lg:sticky lg:top-20">
            <div>
              <div className="eyebrow mb-1.5">主题 <span className="text-ink-tertiary normal-case font-normal">· 7 类题材联动</span></div>
              <input value={topic} onChange={e => setTopic(e.target.value)} placeholder="如:冰雹预警 / 本地油价"
                className="w-full px-3 py-2 rounded-lg border border-hairline bg-surface-1 text-sm focus:border-accent focus:bg-white outline-none transition" />
              {/* 维度一 7 类题材 tab + 当前组的子主题 chip。
                  点子主题 = 一键填满 6 维 (hook/tone/filming/packaging/structure/sellpoint)。
                  解决"主题快选不联动钩子"摩擦 — UX 截图反馈。 */}
              <div className="mt-2 flex flex-wrap gap-1">
                {TOPIC_GROUPS.map(g => {
                  const on = activeTopicGroup === g.id;
                  return (
                    <button key={g.id} onClick={() => setActiveTopicGroup(g.id)}
                      title={`${g.label} · 点子主题一键设 hook=${g.hookDefault}/tone=${g.toneDefault}/filming=${g.filmingDefault}/packaging=${g.packagingDefault}/structure=${g.structureDefault}/sellpoint=${g.sellpointDefault}`}
                      className={`text-[10px] px-1.5 py-0.5 rounded-full border transition ${on ? 'bg-accent/15 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-subtle hover:border-accent/40'}`}>
                      {g.emoji} {g.label}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {TOPIC_GROUPS.find(g => g.id === activeTopicGroup)?.topics.map(t => (
                  <button key={t}
                    onClick={() => {
                      const g = TOPIC_GROUPS.find(gg => gg.id === activeTopicGroup);
                      if (g) applyTopicChip(g, t);
                    }}
                    className="text-[10px] px-2 py-0.5 rounded-full bg-surface-2 hover:bg-accent/10 hover:text-accent hover:border-accent/40 text-ink-muted border border-hairline transition">
                    💡 {t}
                  </button>
                ))}
              </div>
              <p className="text-[9px] text-ink-tertiary mt-1 leading-relaxed">
                点子主题 chip = 同时设主题 + hook + tone + 拍摄 + 包装 + 公式 + 卖点(6 维联动)
              </p>
            </div>

            {/* 🎯 自由卖点 / 提示词补充 — 自定义题材(油价/gas price 等)预设卖点套不上时,
                在这写真实卖点/角度/提示词,直接喂进生成 prompt。预设 chip 仍可选,不强制。 */}
            <div>
              <div className="eyebrow mb-1.5">🎯 卖点 / 提示词补充 <span className="text-ink-tertiary normal-case font-normal">· 可选 · 自定义题材推荐填</span></div>
              <textarea value={extraPrompt} onChange={e => setExtraPrompt(e.target.value)} rows={2}
                placeholder="自定义题材在这写卖点/角度。例(油价):NewsBreak 实时本地油价 + 最低价加油站推送,通勤族每周省一箱油钱"
                className="w-full px-3 py-2 rounded-lg border border-hairline bg-surface-1 text-sm focus:border-accent focus:bg-white outline-none transition resize-none leading-relaxed" />
            </div>

            {/* 🍳 Preset 配方 — 一键应用 5 个字段 (genre/tone/filming/packaging + topic 建议)。
                视频分类.docx 的 6 维 80% 高频组合都在这里;懒得调的用户点一个就开干。 */}
            <div>
              <div className="eyebrow mb-1.5 flex items-center justify-between">
                <span>🍳 配方 <span className="text-ink-tertiary normal-case font-normal">· 一键起飞</span></span>
                {activePreset && (
                  <button onClick={clearPreset} className="text-[10px] text-ink-tertiary hover:text-rose-500 normal-case font-normal" title="清空 preset(配方)默认值,回到纯手动">清空</button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SCRIPT_PRESETS.map(p => {
                  const on = activePreset === p.id;
                  return (
                    <button
                      key={p.id}
                      onClick={() => applyPreset(p)}
                      title={p.hint}
                      className={`text-left px-2 py-1.5 rounded-lg border text-[11px] leading-tight transition ${on ? 'bg-accent/15 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}
                    >
                      <div className="flex items-center gap-1">
                        <span>{p.emoji}</span>
                        <span className="truncate">{p.label}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {activePreset && (
                <div className="mt-1.5 text-[10px] text-ink-tertiary leading-relaxed">
                  {SCRIPT_PRESETS.find(p => p.id === activePreset)?.hint}
                </div>
              )}
            </div>

            <div>
              <div className="eyebrow mb-1.5">hook 原型 <span className="text-ink-tertiary normal-case font-normal">· 可多选</span></div>
              <div className="grid grid-cols-2 gap-1.5">
                {HOOK_KEYS.map(k => {
                  const on = genres.has(k);
                  return (
                    <button key={k} onClick={() => toggleGenre(k)}
                      className={`text-left px-2 py-1.5 rounded-lg border text-[11px] transition ${on ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}>
                      <span className="mr-1">{HOOK_LABELS[k].icon}</span>{HOOK_LABELS[k].label}
                    </button>
                  );
                })}
              </div>
            </div>

            <Field label="目标 app">
              <div className="flex gap-1.5">
                {(['newsbreak', 'local-all'] as AppKey[]).map(a => (
                  <button key={a} onClick={() => setApp(a)} className={`flex-1 px-2 py-1.5 rounded-lg text-[11px] border transition ${app === a ? 'bg-accent text-white border-accent' : 'bg-surface-2 border-hairline text-ink-muted hover:bg-surface-3'}`}>
                    {a === 'newsbreak' ? 'NewsBreak' : 'local-all'}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="时长 · CTA 另加">
              <div className="flex gap-1.5">
                {[20, 25, 30].map(d => (
                  <button key={d} onClick={() => setDuration(d)} className={`flex-1 px-2 py-1.5 rounded-lg text-[11px] border transition ${duration === d ? 'bg-accent text-white border-accent' : 'bg-surface-2 border-hairline text-ink-muted hover:bg-surface-3'}`}>{d}s</button>
                ))}
              </div>
            </Field>
            <Field label="变体数">
              <div className="flex gap-1.5">
                {[2, 3, 4].map(n => (
                  <button key={n} onClick={() => setCount(n)} className={`flex-1 px-2 py-1.5 rounded-lg text-[11px] border transition ${count === n ? 'bg-accent text-white border-accent' : 'bg-surface-2 border-hairline text-ink-muted hover:bg-surface-3'}`}>{n} 个</button>
                ))}
              </div>
            </Field>
            <Field label="语气">
              <div className="flex flex-wrap gap-1">
                {TONES.map(tn => (
                  <button key={tn.key} onClick={() => setTone(tn.key)} className={`px-2 py-1 rounded-full text-[10px] border transition ${tone === tn.key ? 'bg-ink text-white border-ink' : 'bg-surface-2 border-hairline text-ink-muted hover:bg-surface-3'}`}>{tn.label}</button>
                ))}
              </div>
            </Field>

            {/* 🎬 高级:6 维全展开 (视频分类.docx 维度二三五六)。
                折叠区,默认收起。点开后可单独调:叙事公式 + 营销卖点 + 出镜 + 视觉包装。
                未选 = agent 自决;选了 = 整批默认,agent 可在合理范围微调。 */}
            <div className="border-t border-hairline pt-3">
              <button
                onClick={() => setAdvancedOpen(o => !o)}
                className="w-full flex items-center justify-between text-[11px] text-ink-muted hover:text-accent transition"
                title="展开 6 维分类全部单独调整"
              >
                <span className="eyebrow">🎬 公式 / 卖点 / 拍摄 / 包装 高级</span>
                <span className="text-ink-tertiary">{advancedOpen ? '▾' : '▸'}</span>
              </button>
              {advancedOpen && (
                <div className="mt-2.5 space-y-3">
                  <div>
                    <div className="text-[10px] text-ink-tertiary mb-1.5">体裁 · 2 选 1 <span className="text-rose-600">(维度七 · ★头号 fork · 决定镜头数)</span></div>
                    <div className="grid grid-cols-2 gap-1">
                      {FORMAT_KEYS.map(k => {
                        const on = format === k;
                        return (
                          <button key={k} onClick={() => { setFormat(on ? undefined : k); setActivePreset(null); }}
                            title={FORMAT_LABELS[k].hint}
                            className={`text-left px-2 py-1 rounded-md border text-[10px] leading-tight transition ${on ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}>
                            {FORMAT_LABELS[k].icon} {FORMAT_LABELS[k].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-tertiary mb-1.5">叙事公式 · 6 选 1 <span className="text-amber-600">(维度二)</span></div>
                    <div className="grid grid-cols-2 gap-1">
                      {STRUCTURE_KEYS.map(k => {
                        const on = structure === k;
                        return (
                          <button key={k} onClick={() => { setStructure(on ? undefined : k); setActivePreset(null); }}
                            title={STRUCTURE_LABELS[k].formula}
                            className={`text-left px-2 py-1 rounded-md border text-[10px] leading-tight transition ${on ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}>
                            {STRUCTURE_LABELS[k].icon} {STRUCTURE_LABELS[k].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-tertiary mb-1.5">营销卖点 · 7 选 1 <span className="text-amber-600">(维度三 · proof 段强推)</span></div>
                    <div className="grid grid-cols-2 gap-1">
                      {SELLPOINT_KEYS.map(k => {
                        const on = sellpoint === k;
                        return (
                          <button key={k} onClick={() => { setSellpoint(on ? undefined : k); setActivePreset(null); }}
                            title={SELLPOINT_LABELS[k].hint}
                            className={`text-left px-2 py-1 rounded-md border text-[10px] leading-tight transition ${on ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}>
                            {SELLPOINT_LABELS[k].icon} {SELLPOINT_LABELS[k].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-tertiary mb-1.5">出镜方式 · 4 选 1 <span className="text-amber-600">(维度五)</span></div>
                    <div className="grid grid-cols-2 gap-1">
                      {FILMING_KEYS.map(k => {
                        const on = filming === k;
                        return (
                          <button key={k} onClick={() => { setFilming(on ? undefined : k); setActivePreset(null); }}
                            title={FILMING_LABELS[k].hint}
                            className={`text-left px-2 py-1 rounded-md border text-[10px] leading-tight transition ${on ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}>
                            {FILMING_LABELS[k].icon} {FILMING_LABELS[k].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-tertiary mb-1.5">视觉包装 · 6 选 1 <span className="text-amber-600">(维度六)</span></div>
                    <div className="grid grid-cols-2 gap-1">
                      {PACKAGING_KEYS.map(k => {
                        const on = packaging === k;
                        return (
                          <button key={k} onClick={() => { setPackaging(on ? undefined : k); setActivePreset(null); }}
                            title={PACKAGING_LABELS[k].hint}
                            className={`text-left px-2 py-1 rounded-md border text-[10px] leading-tight transition ${on ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}>
                            {PACKAGING_LABELS[k].icon} {PACKAGING_LABELS[k].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <p className="text-[9px] text-ink-tertiary leading-relaxed">
                    留空 = agent 按主题自动选;选了 = 整批变体默认值,agent 可在合理范围微调。
                  </p>
                </div>
              )}
            </div>

            <button onClick={generate} disabled={!canGenerate}
              className="w-full px-4 py-2.5 rounded-lg bg-accent text-white font-semibold text-sm hover:bg-accent-hover disabled:bg-surface-4 disabled:text-ink-tertiary transition">
              {busy ? '⏳ 生成中…' : variants.length ? '⚡ 重新生成' : '⚡ 生成剧本'}
            </button>
          </aside>

          {/* ② 结果 + 对话编辑
              结构:错误 banner → variants(有才显示,没有给 EmptyState 占位)→
              生成中 streaming(busy 才显示)→ **AgentChatPanel 永远显示** →
              存库按钮(有 variants 才能点)。chat panel 不再藏在 hasResult IF 里,
              用户从一进 /studio 就能看到/用它。 */}
          <main className="space-y-3 min-w-0">
            {err && (() => {
              // "agent 跑偏" 类提示 (开头 ⚠ 或 ℹ + 含"剧本变体" / "JSON" 关键字) → 加重发按钮
              const isAgentDrift = /剧本变体|ScriptVariant|转成剧本|跑偏/.test(err);
              const isInfo = err.startsWith('ℹ');
              return (
                <div className={`text-[12px] px-3 py-2 rounded-lg border ${isInfo ? 'bg-blue-50 border-blue-200 text-blue-800' : isAgentDrift ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 whitespace-pre-wrap leading-relaxed">{err}</div>
                    <button onClick={() => setErr(null)} className="shrink-0 text-current opacity-60 hover:opacity-100" title="关闭">✕</button>
                  </div>
                  {isAgentDrift && !busy && (
                    <button
                      onClick={nudgeAgentToScript}
                      className="mt-2 text-[11px] px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium transition"
                    >
                      🔄 让 AI 转成剧本格式
                    </button>
                  )}
                </div>
              );
            })()}

            {/* Variants 列表 / 占位 — 上半区 */}
            {variants.length === 0 && !busy ? (
              <EmptyState />
            ) : (
              <>
                {variants.map((v, i) => <VariantCard key={v.id} v={v} idx={i} duration={duration} />)}
                {busy && variants.length === 0 && (
                  <div className="bg-surface-1 rounded-xl border border-hairline card-shadow p-4">
                    <div className="text-[11px] text-accent mb-2 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" /> AI 首次生成中…
                    </div>
                    <p className="text-sm text-ink-muted whitespace-pre-wrap leading-relaxed">{streaming || '思考中…'}</p>
                  </div>
                )}
              </>
            )}

            {/* 💬 Chat panel — 永远显示,空状态下也能用。用户可以直接通过 chat
                自由发起(不一定要先点左侧"生成剧本"),也能塞参考素材进 prompt。 */}
            <AgentChatPanel
              messages={messages}
              streaming={streaming}
              busy={busy}
              edit={edit}
              onEditChange={setEdit}
              onSend={sendEdit}
              attachments={attachments}
              onRemoveAttachment={removeAttachment}
              onClearAttachments={clearAttachments}
              attachOpen={attachOpen}
              onToggleAttachOpen={() => setAttachOpen(o => !o)}
              pendingText={pendingText}
              onPendingTextChange={setPendingText}
              onAddText={addTextAttachment}
              pendingUrl={pendingUrl}
              onPendingUrlChange={setPendingUrl}
              onAddUrl={addUrlAttachment}
              onFiles={handleFiles}
              fileInputRef={fileInputRef}
              attachErr={attachErr}
              onDismissAttachErr={() => setAttachErr(null)}
              chatScrollRef={chatScrollRef}
              placeholderIdx={chatPlaceholderIdx}
            />

            {/* 存库 — 一键保存,统一 accent 色。variants 空时自动 nudge agent
                转格式 + 自动 POST(用户感知:一次点击)。详见 saveToLibrary 注释。 */}
            <div className="flex items-center justify-end gap-2">
              <span className="text-[10px] text-ink-tertiary">
                {variants.length > 0
                  ? `已生成 ${variants.length} 个变体`
                  : messages.length > 0
                    ? '⚙ 没标准变体 · 保存时会自动转格式'
                    : '⚙ 还没开始对话 · 先生成或输入主题'}
              </span>
              <button
                onClick={saveToLibrary}
                disabled={busy || saving}
                title={variants.length > 0
                  ? `把当前 ${variants.length} 个变体存到剧本库`
                  : messages.length > 0
                    ? '当前没标准变体格式 — 点击会先让 AI 转成 ScriptVariant 然后自动保存'
                    : '请先生成或在 chat 输入主题让 AI 写'}
                className="px-3 py-1.5 rounded-lg bg-accent text-white border border-accent hover:bg-accent-hover text-xs font-medium transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {savedTip
                  ? '✓ 已存到剧本库'
                  : saving
                    ? (variants.length === 0 ? '⏳ 转格式 + 保存中…' : '⏳ 保存中…')
                    : '💾 保存'}
              </button>
            </div>
          </main>

          {/* ③ 剧本库 */}
          <aside className="bg-surface-1 rounded-xl border border-hairline card-shadow p-4 lg:sticky lg:top-20">
            <div className="eyebrow mb-2 flex items-center justify-between">
              <span>🗂 剧本库 ({library.length})</span>
              <button onClick={loadLibrary} title="刷新" className="text-[10px] text-ink-tertiary hover:text-accent">↻</button>
            </div>
            {library.length === 0 ? (
              <p className="text-[11px] text-ink-tertiary">还没存过剧本。生成后点「💾 存库」沉淀到这里。</p>
            ) : (
              <div className="space-y-1.5 max-h-[70vh] overflow-y-auto">
                {library.map(item => {
                  // Show first variant's filming/packaging icons as quick read.
                  const firstV = item.variants?.[0];
                  return (
                    <button key={item._id} onClick={() => loadFromLibrary(item)}
                      className="w-full text-left p-2 rounded-lg bg-surface-2 hover:bg-accent/5 border border-hairline hover:border-accent/30 transition">
                      <div className="text-[11px] font-medium text-ink truncate">{item.topic || '未命名'} · {item.variants.length} 变体</div>
                      <div className="text-[10px] text-ink-tertiary flex items-center gap-1 mt-0.5 flex-wrap">
                        <span>{item.app === 'newsbreak' ? 'NewsBreak' : 'local-all'}</span>·<span>{item.duration}s</span>·
                        <span>{(item.genres || []).slice(0, 3).map(g => HOOK_LABELS[g]?.icon).join('')}</span>
                        {firstV?.structure && <span title={STRUCTURE_LABELS[firstV.structure].label}>{STRUCTURE_LABELS[firstV.structure].icon}</span>}
                        {firstV?.sellpoint && <span title={SELLPOINT_LABELS[firstV.sellpoint].label}>{SELLPOINT_LABELS[firstV.sellpoint].icon}</span>}
                        {firstV?.filming && <span title={FILMING_LABELS[firstV.filming].label}>{FILMING_LABELS[firstV.filming].icon}</span>}
                        {firstV?.packaging && <span title={PACKAGING_LABELS[firstV.packaging].label}>{PACKAGING_LABELS[firstV.packaging].icon}</span>}
                      </div>
                      {isAdmin && item.created_by && (
                        <div className="text-[9px] text-ink-tertiary mt-0.5">👤 {item.created_by}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

// ── SSE frame 解析 ("event: TYPE\ndata: JSON") ──
function parseFrame(frame: string): any | null {
  let data = '';
  for (const line of frame.split('\n')) {
    if (line.startsWith('data: ')) data += line.slice(6);
    else if (line.startsWith('data:')) data += line.slice(5);
  }
  if (!data) return null;
  try { return JSON.parse(data); } catch { return null; }
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><div className="eyebrow mb-1.5">{label}</div>{children}</div>;
}

function VariantCard({ v, idx, duration }: { v: ScriptVariant; idx: number; duration: number }) {
  const h = HOOK_LABELS[v.genre];
  const fm = v.format ? FORMAT_LABELS[v.format] : null;
  const fl = v.filming ? FILMING_LABELS[v.filming] : null;
  const pk = v.packaging ? PACKAGING_LABELS[v.packaging] : null;
  const st = v.structure ? STRUCTURE_LABELS[v.structure] : null;
  const sp = v.sellpoint ? SELLPOINT_LABELS[v.sellpoint] : null;
  const [copied, setCopied] = useState(false);

  // 产线指令一行紧凑展示 — 卡片右上空间有限,4 chip 容易换行
  // 改成"📐 公式 / 卖点 · 拍 / 包"一行 hover 时显示完整信息。
  const productionTags: string[] = [];
  if (fm) productionTags.push(`${fm.icon}${fm.label}`);
  if (st) productionTags.push(`${st.icon}${st.label}`);
  if (sp) productionTags.push(`${sp.icon}${sp.label}`);
  if (fl) productionTags.push(`${fl.icon}${fl.label}`);
  if (pk) productionTags.push(`${pk.icon}${pk.label}`);

  function copy() {
    const productionLine = (fm || st || sp || fl || pk)
      ? `${fm ? `\n【体裁】${fm.icon} ${fm.label}` : ''}\n【公式】${st ? `${st.icon} ${st.label} (${st.formula})` : '-'}\n【卖点】${sp ? `${sp.icon} ${sp.label}` : '-'}\n【拍摄】${fl ? `${fl.icon} ${fl.label}` : '-'}\n【包装】${pk ? `${pk.icon} ${pk.label}` : '-'}`
      : '';
    const z = (en: string, zh?: string) => (zh ? `${en}\n${zh}` : en);
    const arcLine = v.emotion_arc ? `\n【情绪曲线】${v.emotion_arc}` : '';
    const text = `【HOOK 0-3s】${z(v.hook, v.hook_zh)}\n【信息冲击】${z(v.impact, v.impact_zh)}\n【紧迫/可信】${z(v.proof, v.proof_zh)}\n【CTA】${z(v.cta, v.cta_zh)}${arcLine}\n【分镜】${v.shots} 镜 · 竖屏 9:16 · ${duration}s + CTA${productionLine}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  }
  return (
    <div className="bg-surface-1 rounded-xl border border-hairline card-shadow p-4 fade-in">
      <div className="flex items-center justify-between mb-3 gap-2">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="text-xs font-semibold text-ink">变体 {String.fromCharCode(65 + idx)}</span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-accent/10 text-accent border border-accent/20">{h?.icon} {h?.label}</span>
          {v.badge && <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">{v.badge}</span>}
        </div>
        <button onClick={copy} className="text-[11px] px-2 py-0.5 rounded-md bg-surface-2 hover:bg-surface-3 border border-hairline text-ink-muted transition shrink-0">{copied ? '✓' : '📋'}</button>
      </div>
      {productionTags.length > 0 && (
        <div
          className="mb-3 -mt-1 text-[10px] text-ink-tertiary flex items-center gap-1.5 flex-wrap"
          title={[fm && `体裁: ${fm.hint}`, st && `公式: ${st.formula}`, sp && `卖点: ${sp.hint}`, fl && `拍摄: ${fl.hint}`, pk && `包装: ${pk.hint}`].filter(Boolean).join(' · ')}
        >
          <span className="text-ink-subtle font-medium">📐 产线</span>
          <span>{productionTags.join(' · ')}</span>
        </div>
      )}
      {v.emotion_arc && (
        <div
          className="mb-3 text-[11px] flex items-center gap-1.5 flex-wrap rounded-lg px-2.5 py-1.5 bg-gradient-to-r from-rose-50 to-emerald-50 border border-hairline"
          title="爆款核心 · 整片连续负→正情绪弧线(7 个真实爆款 7/7 都有)。起点必须是负面张力,终点是正向行动。"
        >
          <span className="text-ink-subtle font-medium shrink-0">💓 情绪曲线</span>
          <span className="text-ink-muted font-medium">{v.emotion_arc}</span>
        </div>
      )}
      <div className="space-y-2 text-sm">
        <Line tag="HOOK 0-3s" cls="bg-rose-50 text-rose-700 border-rose-200" text={v.hook} zh={v.hook_zh} bold />
        <Line tag="信息冲击" cls="bg-surface-2 text-ink-muted border-hairline" text={v.impact} zh={v.impact_zh} />
        <Line tag="紧迫/可信" cls="bg-surface-2 text-ink-muted border-hairline" text={v.proof} zh={v.proof_zh} />
        <Line tag="CTA" cls="bg-accent/10 text-accent border-accent/20" text={v.cta} zh={v.cta_zh} bold />
      </div>
      <div className="mt-3 pt-3 border-t border-hairline flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[10px] text-ink-tertiary">📐 {v.shots} 镜 · 竖屏 9:16 · {duration}s + CTA</span>
        <div className="flex items-center gap-1.5">
          <button disabled title="下游 · 待接" className="text-[11px] px-2.5 py-1 rounded-md bg-surface-2/50 border border-hairline text-ink-tertiary cursor-not-allowed">📐 生成分镜</button>
          <button disabled title="下游 · 待接" className="text-[11px] px-2.5 py-1 rounded-md bg-surface-2/50 border border-hairline text-ink-tertiary cursor-not-allowed">🎥 转视频生成</button>
        </div>
      </div>
    </div>
  );
}

function Line({ tag, cls, text, zh, bold }: { tag: string; cls: string; text: string; zh?: string; bold?: boolean }) {
  return (
    <div className="flex gap-2">
      <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded border h-fit mt-0.5 ${cls}`}>{tag}</span>
      <div className="min-w-0">
        <p className={`text-ink-muted leading-relaxed ${bold ? 'font-medium text-ink' : ''}`}>{text}</p>
        {zh && <p className="text-[12px] text-ink-tertiary leading-relaxed mt-0.5">{zh}</p>}
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="bg-surface-1 rounded-xl border border-dashed border-hairline-strong p-10 text-center">
      <div className="text-4xl mb-3">🎬</div>
      <h3 className="text-sm font-semibold text-ink mb-1">选主题 + hook 原型,生成投流钩子剧本</h3>
      <p className="text-xs text-ink-subtle max-w-md mx-auto leading-relaxed">
        左侧配置后点「⚡ 生成剧本」,AI 按 <b>Hook → 信息冲击 → 紧迫可信 → CTA</b> 产出多变体。
        生成后可在下方<b>对话框实时编辑</b>(如"变体A开头换数字钩子"),满意了点「💾 存库」。
      </p>
    </div>
  );
}

// ─── AgentChatPanel ─────────────────────────────────────────────────────────
// Studio 的多轮对话面板 + 参考素材 attachment dock。
//
// Layout: 顶部 attachment 折叠区 (chips + 加附件 UI) → 中间消息流 (滚动) →
//          底部多行输入 + 发送按钮。
//
// 参考素材类型 (Phase 1):
//   - 文本粘贴 (textarea → 直接塞 message)
//   - URL (服务端 fetch + HTML strip)
//   - .txt / .md / .html / .json / .csv / .srt / .vtt 文件 (前端 file.text())
//   Phase 2 才支持 PDF / DOCX / Video 真转换 — 当前给出友好降级提示。
function AgentChatPanel(props: {
  messages: ChatMsg[];
  streaming: string;
  busy: boolean;
  edit: string;
  onEditChange: (v: string) => void;
  onSend: () => void;
  attachments: ReferenceAttachment[];
  onRemoveAttachment: (i: number) => void;
  onClearAttachments: () => void;
  attachOpen: boolean;
  onToggleAttachOpen: () => void;
  pendingText: string;
  onPendingTextChange: (v: string) => void;
  onAddText: () => void;
  pendingUrl: string;
  onPendingUrlChange: (v: string) => void;
  onAddUrl: () => void;
  onFiles: (files: FileList | null) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  attachErr: string | null;
  onDismissAttachErr: () => void;
  chatScrollRef: React.RefObject<HTMLDivElement | null>;
  /** v2026-05-28 · 父级轮换 placeholder 索引,给用户多个编辑指令灵感 */
  placeholderIdx: number;
}) {
  const {
    messages, streaming, busy, edit, onEditChange, onSend,
    attachments, onRemoveAttachment, onClearAttachments,
    attachOpen, onToggleAttachOpen,
    pendingText, onPendingTextChange, onAddText,
    pendingUrl, onPendingUrlChange, onAddUrl,
    onFiles, fileInputRef, attachErr, onDismissAttachErr, chatScrollRef,
    placeholderIdx,
  } = props;

  // v2 — Drag-and-drop support. Tracks whether files are being dragged over
  // the chat panel so we can highlight the drop zone. Uses a depth counter
  // because nested children fire dragenter/dragleave events that would
  // otherwise flicker the highlight (every child enter = +1, leave = -1,
  // panel is "active" iff counter > 0).
  const [dragDepth, setDragDepth] = useState(0);
  const dragActive = dragDepth > 0;

  function onPaperclipClick() {
    fileInputRef.current?.click();
  }
  function onDragEnter(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (e.dataTransfer?.types?.includes('Files')) {
      setDragDepth(d => d + 1);
    }
  }
  function onDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragDepth(d => Math.max(0, d - 1));
  }
  function onDragOver(e: React.DragEvent<HTMLDivElement>) {
    // Must preventDefault on dragover for drop to fire (HTML5 quirk).
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }
  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragDepth(0);
    if (e.dataTransfer?.files?.length) {
      onFiles(e.dataTransfer.files);
    }
  }

  return (
    <div
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`bg-surface-1 rounded-xl border card-shadow overflow-hidden flex flex-col transition relative ${
        dragActive ? 'border-accent ring-2 ring-accent/30' : 'border-hairline'
      }`}
    >
      {/* Always-mounted hidden file input. Triggered by 📎 buttons (both the
          one in the input row AND the one inside the collapsible dock).
          MUST live at panel root, not inside the collapsible — when the dock
          is collapsed its children aren't in DOM, so a ref pointing inside
          would be null and .click() would silently no-op. */}
      <input
        ref={fileInputRef as React.RefObject<HTMLInputElement>}
        type="file"
        multiple
        accept=".txt,.md,.markdown,.html,.htm,.json,.csv,.tsv,.log,.srt,.vtt,.pdf,.docx,text/*,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={e => onFiles(e.target.files)}
        className="hidden"
      />

      {/* Header — 标题 + attachment 总数 + 折叠按钮 */}
      <div className="px-4 py-2.5 border-b border-hairline bg-gradient-to-r from-accent/5 to-transparent flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold text-ink">💬 剧本对话</span>
          {messages.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-accent/10 text-accent">
              {Math.ceil(messages.length / 2)} 轮
            </span>
          )}
          {attachments.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              📎 {attachments.length} 个参考
            </span>
          )}
        </div>
        <button
          onClick={onToggleAttachOpen}
          className="text-[11px] px-2 py-1 rounded-md bg-surface-2 hover:bg-surface-3 border border-hairline text-ink-muted transition"
          title="展开/收起参考素材上传区"
        >
          {attachOpen ? '收起 ▴' : '📎 加参考 ▾'}
        </button>
      </div>

      {/* Attachment dock — 默认收起,点 "📎 加参考" 展开 */}
      {attachOpen && (
        <div className="px-4 py-3 border-b border-hairline bg-surface-2/40 space-y-2.5">
          <div className="text-[10px] text-ink-tertiary">
            参考素材塞进下轮 prompt,agent 会基于它生成/改剧本。支持:文本粘贴 · URL · .txt/.md/.html/.json/.csv/.srt/.vtt · <b className="text-emerald-700">PDF / Word</b> (后端自动解析)。
            <span className="text-amber-700">视频暂需先用 funasr-transcribe 转 .txt。</span>
          </div>

          {/* 文件上传 button — 触发 panel-root 的隐藏 input(fileInputRef
              永远 mount 在 panel 根部,避免折叠时点击没反应) */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={onPaperclipClick}
              className="text-[11px] px-2.5 py-1 rounded-md bg-surface-1 hover:bg-surface-3 border border-hairline text-ink-muted transition"
            >
              📂 选文件
            </button>
            <span className="text-[10px] text-ink-tertiary">支持多选 · 单文件 ≤ 1MB · 也可以直接拖到对话框</span>
          </div>

          {/* URL paste */}
          <div className="flex items-center gap-2">
            <input
              value={pendingUrl}
              onChange={e => onPendingUrlChange(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onAddUrl(); } }}
              placeholder="🔗 参考 URL (https://...,服务端 fetch + 提纯文本)"
              className="flex-1 px-2.5 py-1.5 rounded-md border border-hairline bg-surface-1 text-[12px] focus:border-accent focus:bg-white outline-none transition"
            />
            <button
              onClick={onAddUrl}
              disabled={!pendingUrl.trim()}
              className="text-[11px] px-2.5 py-1.5 rounded-md bg-accent text-white hover:bg-accent-hover disabled:bg-surface-4 disabled:text-ink-tertiary transition"
            >+ 加 URL</button>
          </div>

          {/* Text paste */}
          <div className="flex items-start gap-2">
            <textarea
              value={pendingText}
              onChange={e => onPendingTextChange(e.target.value)}
              placeholder="📝 粘贴参考文本(剧本草稿、竞品文案、产品 brief、转录稿等)"
              rows={3}
              className="flex-1 px-2.5 py-1.5 rounded-md border border-hairline bg-surface-1 text-[12px] focus:border-accent focus:bg-white outline-none transition resize-y"
            />
            <button
              onClick={onAddText}
              disabled={!pendingText.trim()}
              className="text-[11px] px-2.5 py-1.5 rounded-md bg-accent text-white hover:bg-accent-hover disabled:bg-surface-4 disabled:text-ink-tertiary transition self-start"
            >+ 加文本</button>
          </div>

          {/* Attachment error (e.g. PDF/Video 降级提示) */}
          {attachErr && (
            <div className="text-[11px] px-2.5 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 flex items-start justify-between gap-2">
              <span>⚠ {attachErr}</span>
              <button onClick={onDismissAttachErr} className="text-amber-600 hover:text-amber-900 shrink-0">✕</button>
            </div>
          )}

          {/* Attachment chips list */}
          {attachments.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] text-ink-tertiary flex items-center justify-between">
                <span>当前 attachment ({attachments.length})</span>
                <button onClick={onClearAttachments} className="text-rose-600 hover:underline">清空</button>
              </div>
              <div className="flex flex-wrap gap-1">
                {attachments.map((a, i) => (
                  <span key={i} className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-surface-1 border border-hairline text-ink-muted">
                    <span>{a.kind === 'url' ? '🔗' : a.kind === 'video-transcript' ? '🎙' : '📝'}</span>
                    <span className="max-w-[140px] truncate" title={a.name}>{a.name}</span>
                    {typeof a.sizeHint === 'number' && (
                      <span className="text-ink-tertiary">·{a.sizeHint > 1024 ? `${(a.sizeHint / 1024).toFixed(1)}KB` : `${a.sizeHint}B`}</span>
                    )}
                    <button
                      onClick={() => onRemoveAttachment(i)}
                      className="text-ink-tertiary hover:text-rose-600 transition"
                      title="移除"
                    >×</button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Messages scroll area */}
      <div ref={chatScrollRef as React.RefObject<HTMLDivElement>} className="flex-1 overflow-y-auto max-h-[420px] px-4 py-3 space-y-3">
        {messages.length === 0 && !streaming ? (
          <p className="text-[11px] text-ink-tertiary text-center py-6">
            还没有对话。先点左侧「⚡ 生成剧本」起头,然后在这里实时迭代。
          </p>
        ) : (
          <>
            {messages.map((m, i) => (
              <div key={i} className={`text-[13px] leading-relaxed ${m.role === 'user' ? 'text-ink' : 'text-ink-muted'}`}>
                <div className={`text-[10px] mb-0.5 font-medium ${m.role === 'user' ? 'text-accent' : 'text-ink-tertiary'}`}>
                  {m.role === 'user' ? '你' : 'AI'}
                </div>
                <div className={`whitespace-pre-wrap break-words ${m.role === 'user' ? 'pl-3 border-l-2 border-accent/40' : 'pl-3 border-l-2 border-hairline-strong'}`}>
                  {m.role === 'assistant' ? (stripFences(m.content) || '(已更新变体,见上方卡片)') : m.content}
                </div>
              </div>
            ))}
            {busy && (
              <div className="text-[13px] leading-relaxed text-ink-muted">
                <div className="text-[10px] mb-0.5 font-medium text-ink-tertiary flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" /> AI
                </div>
                <div className="pl-3 border-l-2 border-accent/40 whitespace-pre-wrap break-words">
                  {streaming || '思考中…'}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Input row — ChatGPT-style: 📎 button 在 textarea 旁边, 点了直接打开
          文件选择;同时整个 panel 支持 drag-and-drop 拖文件进来。 */}
      <div className="px-3 py-2 border-t border-hairline bg-surface-2/30 flex items-end gap-2">
        <button
          type="button"
          onClick={onPaperclipClick}
          disabled={busy}
          title="📎 上传参考素材文件 (.txt/.md/.html/.json/.csv/.srt/.vtt/.pdf/.docx) · 或直接拖文件到对话框任意位置"
          className="shrink-0 px-2.5 py-2 rounded-lg bg-surface-1 hover:bg-accent/10 hover:text-accent border border-hairline text-ink-muted text-sm transition disabled:opacity-40"
        >
          📎
        </button>
        <textarea
          value={edit}
          onChange={e => onEditChange(e.target.value)}
          // v2026-06-02: Enter 只换行,**不发送**。用户必须点 [发送]。
          // 编辑长指令时手抖按 Enter 飞出去的痛点根治。
          disabled={busy}
          rows={2}
          placeholder={`对话编辑或新指令 — ${CHAT_PLACEHOLDERS[placeholderIdx % CHAT_PLACEHOLDERS.length]} · 📎 传文件 · Enter 换行 · 点 [发送] 才发`}
          className="flex-1 px-3 py-2 rounded-lg border border-hairline bg-surface-1 text-sm focus:border-accent focus:bg-white outline-none transition disabled:opacity-60 resize-none"
        />
        <button
          onClick={onSend}
          disabled={busy || !edit.trim()}
          className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent-hover disabled:bg-surface-4 disabled:text-ink-tertiary transition self-stretch"
        >
          {busy ? '⏳' : '💬 发送'}
        </button>
      </div>

      {/* Drag-over overlay — 拖文件时整个 panel 变成"drop here"提示 */}
      {dragActive && (
        <div className="absolute inset-0 bg-accent/10 border-2 border-dashed border-accent rounded-xl pointer-events-none flex items-center justify-center z-10">
          <div className="bg-white/95 backdrop-blur px-6 py-4 rounded-xl shadow-lg text-center">
            <div className="text-3xl mb-1">📎</div>
            <div className="text-sm font-semibold text-accent">松手把文件加进参考素材</div>
            <div className="text-[11px] text-ink-muted mt-1">支持 .txt / .md / .html / .json / .csv / .srt / .vtt / .pdf / .docx</div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── GrantAccessModal ────────────────────────────────────────────────────
// v2026-05-28 · 一键授权弹窗。admin 把自己名下所有剧本 + 剧本工作台对话历史
// 共享给指定 username 列表。被授权人只读 (不能改/删 admin 的内容)。
// 不影响其他 chat app (投放助手/监控/调度) 的隔离。
function GrantAccessModal({ onClose }: { onClose: () => void }) {
  const [input, setInput] = useState('');
  const [includeScripts, setIncludeScripts] = useState(true);
  const [includeChats, setIncludeChats] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; granted_to?: string[]; scripts_updated?: number; chats_updated?: number; error?: string } | null>(null);

  async function submit() {
    if (busy) return;
    const usernames = input.split(/[,，;\s]+/).map(s => s.trim()).filter(Boolean);
    if (usernames.length === 0) {
      setResult({ ok: false, error: '请输入至少 1 个 username (例如:aaa)' });
      return;
    }
    setBusy(true); setResult(null);
    try {
      const r = await fetch('/api/studio/grant-access', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usernames, include_scripts: includeScripts, include_chats: includeChats }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setResult({ ok: false, error: d?.error || `HTTP ${r.status}` });
      } else {
        setResult({ ok: true, ...d });
      }
    } catch (e: any) {
      setResult({ ok: false, error: e?.message || String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-surface-1 rounded-xl border border-hairline card-shadow-lg max-w-lg w-full overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-hairline flex items-center justify-between bg-gradient-to-r from-accent/5 to-transparent">
          <h2 className="text-sm font-semibold text-ink">👥 一键授权 · 剧本工作台</h2>
          <button onClick={onClose} className="text-ink-tertiary hover:text-ink text-lg leading-none">✕</button>
        </div>
        <div className="p-5 space-y-4">
          <div>
            <div className="eyebrow mb-1.5">授权给哪些用户 <span className="text-ink-tertiary normal-case font-normal">· 逗号 / 空格分隔</span></div>
            <input
              autoFocus
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="例如:aaa, bbb, kevin"
              className="w-full px-3 py-2 rounded-lg border border-hairline bg-surface-1 text-sm focus:border-accent focus:bg-white outline-none"
              onKeyDown={e => { if (e.key === 'Enter' && !busy) submit(); }}
            />
          </div>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 cursor-pointer text-[12px]">
              <input type="checkbox" checked={includeScripts} onChange={e => setIncludeScripts(e.target.checked)} className="accent-accent" />
              <span>📦 剧本库 (kv_scripts) — 所有你创建的剧本</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-[12px]">
              <input type="checkbox" checked={includeChats} onChange={e => setIncludeChats(e.target.checked)} className="accent-accent" />
              <span>💬 剧本工作台对话历史 (kv_studio_chat_sessions) — 你跟 AI 的剧本创作记录</span>
            </label>
          </div>
          <div className="text-[11px] text-ink-tertiary bg-surface-2 px-3 py-2 rounded-lg leading-relaxed">
            ℹ <b>语义</b>:被授权人能<b>看到</b>(只读)你的剧本 + 剧本工作台对话。<b>不能</b>改、删你的内容。
            如果他们基于你的剧本继续创作,会自动 fork 成他们自己的副本,不污染你的原作。
            <br />⚠ 投放助手 / 监控数据 / 调度对话 <b>不在</b>本次授权范围。
          </div>
          {result && (
            <div className={`text-[12px] px-3 py-2 rounded-lg ${result.ok ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : 'bg-rose-50 border border-rose-200 text-rose-700'}`}>
              {result.ok ? (
                <>
                  ✓ <b>授权完成</b><br />
                  共享给:{result.granted_to?.join(', ')}<br />
                  剧本更新:{result.scripts_updated} 条 · 对话历史更新:{result.chats_updated} 条
                </>
              ) : (
                <>⚠ {result.error}</>
              )}
            </div>
          )}
        </div>
        <div className="px-5 py-3 border-t border-hairline flex items-center justify-end gap-2 bg-surface-2">
          <button onClick={onClose} disabled={busy} className="text-[12px] px-3 py-1.5 rounded-md bg-surface-1 hover:bg-surface-3 border border-hairline text-ink-muted">关闭</button>
          <button onClick={submit} disabled={busy || !input.trim()} className="text-[12px] px-4 py-1.5 rounded-md bg-accent text-white hover:bg-accent-hover disabled:opacity-50">
            {busy ? '⏳ 授权中…' : '🚀 一键授权'}
          </button>
        </div>
      </div>
    </div>
  );
}
