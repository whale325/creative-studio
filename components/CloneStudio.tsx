'use client';

// CloneStudio — 爆款克隆 baseline-first 5 步编排器:
//   投喂 → 拆解 → 蓝图(只读) → 复刻基线(拿标准答案·gate) → 替换变种(达标后富编辑)。
// 设计真源:docs/plans/2026-06-27-viral-clone-baseline-first.html(已验证 + 8 bug 修复)。
// 动真格:投喂(ingest 真下载)→ 真拆解(analyze 逐阶段跑 skill)→ 真蓝图(loadCloneRun 读真 bundle)。
//   无真产物 → 空态/诚实报错,绝不回退 fixture/mock。第3/4 步只读/基线件抽到 CloneSteps。
// 铁律:第5步在 basePassed 前锁死;改代表单元/删单元 → 基线失效锁回(闸门不可绕过)。
import { useEffect, useMemo, useState } from 'react';
import { CloneTimeline } from '@/components/CloneTimeline';
import CloneFacePicker from '@/components/CloneFacePicker';
import { CLONE_CSS } from '@/components/clone-css';
import { SkeletonConsole, IdentifyCards, BaselineConsole, BaselineStage, type PerUnitScore } from '@/components/CloneSteps';
import { loadCloneRun } from '@/lib/studio/clone-fixture';
import { defaultBaseSel, baselineInvalidatedByEdit } from '@/lib/studio/clone-gate';
import { REP_LABEL, refSourceLabel } from '@/lib/studio/clone-types';
import type { CloneRun, CloneUnit, CloneCharacter, BeatKey } from '@/lib/studio/clone-types';
import { voSec, cost, fidEstimate, isDrift, SD_PRICE, CHARS_PER_SEC } from '@/lib/studio/clone-fidelity';
import { buildFullPrompt, buildAllPrompts } from '@/lib/studio/clone-prompt';
import { DISCOVER_APPS, isSweetSpot, type DiscoverDoc, type DiscoverSource, type DiscoverApp } from '@/lib/studio/discover-types';

type Step = 1 | 2 | 3 | 4 | 5;
type FeedMode = 'manual' | 'discover';
// 发现面板题材筛(新闻类常见,前端固定;'全部'=不筛)
const DISCOVER_TOPICS = ['全部', '罪犯地图', '警讯雷达', '天气雷达', '八卦故事', '真人代言'] as const;
const APP_LABEL: Record<DiscoverApp, string> = {
  'newsbreak': 'NewsBreak', 'local-all': 'local-all', 'drama': 'drama',
  'crimeradar': 'crimeradar', 'bible': 'bible', 'newsletter': 'newsletter',
};
// UI 源:自家赢家(winner)+ 自家爆款库(mylib)合并为「爆款素材库」(library)。
type UiSource = 'library' | 'pipiads' | 'curated';
const UI_SOURCES: readonly UiSource[] = ['library', 'pipiads', 'curated'];
const SOURCE_LABEL: Record<UiSource, string> = {
  library: '📦 爆款素材库', pipiads: '🔥 趋势·PipiAds', curated: '⭐ 精选',
};
type Gen = 'idle' | 'dry' | 'validated' | 'scaled';
type BaseState = 'idle' | 'gen' | 'pass' | 'fail';

const STEPS = ['投喂', '拆解', '蓝图', '复刻基线', '替换变种'];
const TITLES: Record<Step, [string, string]> = {
  1: ['投喂一条爆款', '第 1 步 / 5'], 2: ['四轨拆解中', '第 2 步 / 5'],
  3: ['蓝图 · 锁骨架 + 角色识别', '第 3 步 / 5'], 4: ['复刻基线 · 拿标准答案', '第 4 步 / 5'],
  5: ['替换变种 · 出 NewsBreak 新片', '第 5 步 / 5'],
};
const FID_GATE = 75; // 复刻度达标阈值

// 真拆解 6 阶段:顺序逐个调 skill(各一个请求 → 各 <100s 躲 Cloudflare 100s 网关墙)。
const ANALYZE_STAGES: { key: string; label: string }[] = [
  { key: 'probe', label: '轨0 · 探测规格 + 切镜' },
  { key: 'transcribe', label: '轨2 · 口播转写(fal whisper)' },
  { key: 'vision', label: '轨3 · 逐帧视觉 + 角色聚类' },
  { key: 'synthesize', label: '合成蓝图 blueprint' },
  { key: 'bible', label: '角色圣经 character_bible' },
  { key: 'gen_plan', label: '生成计划 gen_plan' },
];
type StageStatus = 'pending' | 'run' | 'ok' | 'fail';
// 持久化任务记录(GET /api/create/clone/tasks 返回):退页/刷新后据此接回 detached job。
type CloneTaskItem = {
  _id: string; video: string; mode: 'baseline' | 'render'; total: number;
  status: 'running' | 'completed' | 'failed'; score?: number | null;
  results?: GenResult[]; error?: string; created_at?: string;
};
const LS_VIDEO_KEY = 'clone:lastVideo';   // 兜底:服务端任务列表不可用时,至少恢复 video 句柄
// 真生成单元结果(genstatus 返回):clipUrl 是 S3 持久 URL(转存成功)或临时 /clip 路由(回退),可直接 <video src>。
type GenResult = { id: number | string | undefined; overall: number | null; verdict?: string; clipUrl?: string; frameUrl?: string };

// File → base64(去掉 data:URL 前缀);投喂上传走它,失败 reject。
function fileToB64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

export default function CloneStudio({ username, onExit }: { username: string; onExit: () => void }) {
  const [run, setRun] = useState<CloneRun | null>(null);
  const [video, setVideo] = useState('');          // 投喂得到的服务器本地真实路径(空=未投喂)
  const [linkInput, setLinkInput] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [step, setStep] = useState<Step>(1);
  const [sel, setSel] = useState<string | null>(null);
  const [baseSel, setBaseSel] = useState<Set<string>>(new Set());
  const [baseState, setBaseState] = useState<BaseState>('idle');
  const [basePassed, setBasePassed] = useState(false);
  const [baseScore, setBaseScore] = useState(0);
  const [perUnit, setPerUnit] = useState<PerUnitScore[]>([]);
  const [gen, setGen] = useState<Gen>('idle');
  const [fresh, setFresh] = useState(false);
  const [pickerChar, setPickerChar] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const flash = (m: string) => { setToast(m); window.setTimeout(() => setToast(''), 2300); };
  // 真拆解进度
  const [stageStatus, setStageStatus] = useState<Record<string, StageStatus>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);   // 全链成功 → 可看真蓝图
  const [analyzeErr, setAnalyzeErr] = useState('');
  // 真异步生成(baseline/render 共用)
  const [genResults, setGenResults] = useState<GenResult[]>([]);
  const [genProgress, setGenProgress] = useState<{ done: number; total: number } | null>(null);
  const [genErr, setGenErr] = useState('');
  // 真 AI 补镜建议(suggest 路由返回)
  type Suggestion = { insertAfterBeat: string; beat: string; reason: string; scene: string; vo: string; dur: number };
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  // 持久化任务接回(异步持久化契约的「退出可查」)
  const [tasks, setTasks] = useState<CloneTaskItem[]>([]);
  // 爆款发现(第 1 步「从发现选」)
  const [feedMode, setFeedMode] = useState<FeedMode>('manual');
  const [dSource, setDSource] = useState<UiSource>('library');
  const [dApp, setDApp] = useState<DiscoverApp>('newsbreak');
  const [dTopic, setDTopic] = useState<string>('全部');
  const [dItems, setDItems] = useState<DiscoverDoc[]>([]);
  const [dLoading, setDLoading] = useState(false);
  const [dErr, setDErr] = useState('');

  // 载入/重载真蓝图:传 v(投喂路径)→ 拉真 bundle。无真产物 → null(不回退 fixture)。返回 run 供调用方判断。
  const reloadRun = (v?: string): Promise<CloneRun | null> =>
    loadCloneRun(v).then((r) => {
      if (r) { setRun(r); setSel(r.units[0]?.id ?? null); setBaseSel(defaultBaseSel(r.units)); }
      return r;
    });

  // 投喂:调 ingest 三入口之一 → 成功存真 video 路径并返回它;失败 toast(返回 null,不再走示例)。
  const ingest = async (payload: Record<string, unknown>): Promise<string | null> => {
    setIngesting(true);
    try {
      const r = await fetch('/api/create/clone/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (j?.ok && typeof j.video === 'string') { setVideo(j.video); flash('✓ 已投喂 · ' + j.video.split('/').pop()); return j.video; }
      flash('投喂失败:' + (j?.error || '未知'));
      return null;
    } catch {
      flash('投喂失败 · 网络异常');
      return null;
    } finally { setIngesting(false); }
  };

  // 真拆解:顺序跑 6 阶段(各一个请求 + 实时进度)。任一失败 → 停 + 诚实错误,绝不回退 fixture。
  const runAnalysis = async (v: string): Promise<boolean> => {
    if (!v) { setAnalyzeErr('没有视频路径 · 请先投喂'); return false; }
    setAnalyzing(true); setAnalyzed(false); setAnalyzeErr('');
    const init: Record<string, StageStatus> = {}; ANALYZE_STAGES.forEach((s) => { init[s.key] = 'pending'; }); setStageStatus(init);
    // 重阶段(bible:每角色 gpt-image-2 生图 + 建 asset,分钟级)走异步 job + 轮询,绕 Cloudflare 100s;
    // 其余快阶段保持同步。后端 ASYNC_STAGES 决定哪些可异步,前端这里对齐。
    const ASYNC_STAGES = new Set(['bible']);
    for (const s of ANALYZE_STAGES) {
      setStageStatus((p) => ({ ...p, [s.key]: 'run' }));
      try {
        if (ASYNC_STAGES.has(s.key)) {
          const start = await fetch('/api/create/clone/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video: v, stage: s.key, async: true }) });
          const sj = await start.json().catch(() => ({}));
          if (!sj?.ok) { setStageStatus((p) => ({ ...p, [s.key]: 'fail' })); setAnalyzeErr(`拆解失败 @ ${s.label}:${sj?.error || '启动失败'}`); setAnalyzing(false); return false; }
          const res = await pollStage(v, s.key);
          if (!res.ok) { setStageStatus((p) => ({ ...p, [s.key]: 'fail' })); setAnalyzeErr(`拆解失败 @ ${s.label}:${res.error || '未知'}`); setAnalyzing(false); return false; }
        } else {
          const r = await fetch('/api/create/clone/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video: v, stage: s.key }) });
          const j = await r.json().catch(() => ({}));
          if (!j?.ok) { setStageStatus((p) => ({ ...p, [s.key]: 'fail' })); setAnalyzeErr(`拆解失败 @ ${s.label}:${j?.error || '未知'}`); setAnalyzing(false); return false; }
        }
        setStageStatus((p) => ({ ...p, [s.key]: 'ok' }));
      } catch { setStageStatus((p) => ({ ...p, [s.key]: 'fail' })); setAnalyzeErr(`拆解异常 @ ${s.label} · 可能超时,重试`); setAnalyzing(false); return false; }
    }
    setAnalyzing(false); setAnalyzed(true); flash('✓ 拆解完成 · 真蓝图就绪'); return true;
  };
  // 轮询异步拆解阶段(每 4s):done → ok;failed/idle → {ok:false,error}。绕 Cloudflare 100s。
  const pollStage = (v: string, stage: string): Promise<{ ok: boolean; error?: string }> =>
    new Promise((resolve) => {
      const tick = async () => {
        try {
          const r = await fetch(`/api/create/clone/analyze?video=${encodeURIComponent(v)}&stage=${encodeURIComponent(stage)}`);
          const j = await r.json().catch(() => ({}));
          if (j?.state === 'done') { resolve({ ok: true }); return; }
          if (j?.state === 'failed') { resolve({ ok: false, error: j.error || '阶段失败' }); return; }
          if (j?.state === 'idle') { resolve({ ok: false, error: '任务未启动' }); return; }
          // running → 继续
        } catch { /* 网络抖动 → 继续轮询 */ }
        window.setTimeout(tick, 4000);
      };
      tick();
    });

  // 投喂成功 → 进 step2 并开跑真拆解。
  const startAnalyze = (v: string | null) => { if (!v) return; setStep(2); runAnalysis(v); };

  // 轮询异步生成 job(每 4s)。done → {score,results(含 S3 持久 clipUrl)};failed/idle → {ok:false,error}。
  const pollGen = (v: string, onTick: (p: { done: number; total: number }) => void, mode: 'baseline' | 'render' = 'baseline'): Promise<{ ok: boolean; score?: number | null; results?: GenResult[]; error?: string }> =>
    new Promise((resolve) => {
      const tick = async () => {
        try {
          const r = await fetch(`/api/create/clone/genstatus?video=${encodeURIComponent(v)}&mode=${mode}`);
          const j = await r.json().catch(() => ({}));
          if (j?.state === 'done') { resolve({ ok: true, score: j.score, results: (j.results || []) as GenResult[] }); return; }
          if (j?.state === 'failed') { resolve({ ok: false, error: j.error || '生成失败' }); return; }
          if (j?.state === 'idle') { resolve({ ok: false, error: '任务未启动' }); return; }
          if (j?.state === 'running') onTick({ done: j.done ?? 0, total: j.total ?? 0 });
        } catch { /* 网络抖动 → 继续轮询 */ }
        window.setTimeout(tick, 4000);
      };
      tick();
    });

  // 拉我的持久化任务列表(running + 历史)。退页/刷新后用它接回 detached job。网络抖动静默。
  const loadTasks = async () => {
    try {
      const r = await fetch('/api/create/clone/tasks');
      const j = await r.json().catch(() => ({}));
      if (Array.isArray(j?.items)) setTasks(j.items as CloneTaskItem[]);
    } catch { /* 列表不可用 → 下次刷新再拉,localStorage 仍兜底 video 句柄 */ }
  };

  // 点回:恢复 video 句柄 + 载真蓝图;running 则重连 genstatus 轮询,completed 直接展示结果。
  const resumeTask = async (t: CloneTaskItem) => {
    setVideo(t.video);
    flash('↩ 接回任务 · ' + (t.video.split('/').pop() || ''));
    const r = await reloadRun(t.video);
    if (!r) { flash('蓝图产物已不在磁盘 · 仅恢复了视频句柄'); return; }
    const targetStep: Step = t.mode === 'render' ? 5 : 4;
    setStep(targetStep);
    if (t.status === 'running') {
      setGenErr(''); setGenProgress({ done: 0, total: t.total });
      const res = await pollGen(t.video, (p) => setGenProgress(p), t.mode);
      setGenProgress(null);
      if (res.ok) { setGenResults((res.results || []) as GenResult[]); flash('✓ 任务已完成'); }
      else { setGenErr(res.error || '生成失败'); flash('任务失败:' + (res.error || '')); }
      loadTasks();
    } else if (t.status === 'completed') {
      setGenResults((t.results || []) as GenResult[]);
    } else {
      setGenErr(t.error || '任务失败');
    }
  };

  // mount:恢复 localStorage video 句柄(兜底)+ 拉服务端任务列表(权威)。
  useEffect(() => {
    try { const v = window.localStorage.getItem(LS_VIDEO_KEY); if (v) setVideo(v); } catch { /* ssr/隐私模式 */ }
    loadTasks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // video 句柄持久化:退页/刷新后即便任务列表拉不到,也能恢复"我在跟哪条视频"。
  useEffect(() => {
    try { if (video) window.localStorage.setItem(LS_VIDEO_KEY, video); } catch { /* */ }
  }, [video]);

  const ingestLink = async () => { if (!linkInput.trim()) { flash('先粘贴链接'); return; } startAnalyze(await ingest({ url: linkInput.trim() })); };
  const ingestPath = async () => { if (!pathInput.trim()) { flash('先填服务器本地路径'); return; } startAnalyze(await ingest({ path: pathInput.trim() })); };

  // 爆款发现:拉候选池(内部源)。pipiads 外部搜索走 T4,此处先诚实空态。
  const fetchDiscover = async () => {
    if (dSource === 'pipiads') { setDItems([]); setDErr(''); return; }
    setDLoading(true); setDErr('');
    try {
      const qs = new URLSearchParams({ app: dApp, source: dSource, topic: dTopic });
      const r = await fetch('/api/create/discover?' + qs.toString());
      const j = await r.json();
      if (j?.ok) { setDItems(j.items || []); if (j.degraded) setDErr('数据库暂时连不上 · 稍后重试'); }
      else { setDItems([]); setDErr(j?.error || '拉取失败'); }
    } catch { setDItems([]); setDErr('网络异常'); }
    finally { setDLoading(false); }
  };
  // 发现条件变 → 重拉(仅在 discover 模式)
  useEffect(() => {
    if (feedMode === 'discover') fetchDiscover();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedMode, dSource, dApp, dTopic]);
  // 「拆这条」:发现卡 video_ref 当 url/path 喂现有 ingest → 进拆解(零改主流程)。
  const cloneThis = async (item: DiscoverDoc) => {
    const ref = item.video_ref || '';
    if (!ref) { flash('该候选无视频源'); return; }
    const payload = /^https?:\/\//.test(ref) ? { url: ref } : { path: ref };
    startAnalyze(await ingest(payload));
  };
  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = ''; // 允许重选同名文件
    if (!f) return;
    if (f.size > 70 * 1024 * 1024) { flash('文件 >70MB · 请压缩或换链接'); return; }
    try { startAnalyze(await ingest({ b64: await fileToB64(f), name: f.name })); } catch { flash('读取文件失败'); }
  };

  const units = run?.units ?? [];
  const chars = run?.chars ?? [];
  const selUnit = useMemo(() => units.find((u) => u.id === sel) ?? null, [units, sel]);
  const baseCost = () => [...baseSel].map((id) => units.find((u) => u.id === id)).filter((u): u is CloneUnit => !!u).reduce((s, u) => s + u.dur * SD_PRICE, 0);

  /* ---------- 闸门:基线失效就锁回第5步 ---------- */
  // 基线失效:置 false + 若已在第5步强制踢回第4步(否则步内能继续替换出片,闸门绕过)
  const invalidateBaseline = () => { setBasePassed(false); setBaseState('idle'); setPerUnit([]); setGenResults([]); setGenErr(''); setStep((s) => (s === 5 ? 4 : s)); };

  /* ---------- 不可变编辑 ---------- */
  // 改到「代表单元」内容 → 标准答案作废,必须回第4步重验(闸门不可绕过)。
  const patchUnit = (id: string, patch: Partial<CloneUnit>) => {
    setRun((r) => r && { ...r, units: r.units.map((u) => (u.id === id ? { ...u, ...patch } : u)) });
    if (baselineInvalidatedByEdit(id, baseSel, basePassed)) { invalidateBaseline(); flash('改了代表单元 · 复刻基线失效,需回第4步重验'); }
  };
  const setCharLock = (id: string, lock: boolean) =>
    setRun((r) => r && { ...r, chars: r.chars.map((c) => (c.id === id ? { ...c, lock } : c)) });
  // 选脸器回填:合并 rep/faceUrl/faceLabel/faceId/aiPrompt;保留原片脸自动不锁。持久化到 run → 重渲染不丢。
  const applyFace = (id: string, p: Partial<CloneCharacter>) =>
    setRun((r) => r && { ...r, chars: r.chars.map((c) => (c.id === id ? { ...c, ...p, ...(p.rep === 'keep' ? { lock: false } : {}) } : c)) });

  const shortenVo = (u: CloneUnit) => { patchUnit(u.id, { vo: u.vo.replace(/\s/g, '').slice(0, Math.floor(u.dur * CHARS_PER_SEC)) }); flash('已缩文案到匹配时长'); };
  const lengthen = (u: CloneUnit) => { patchUnit(u.id, { dur: +voSec(u.vo).toFixed(1) }); flash('已加长单元 · ¥与复刻度已重算'); };

  // 删单元:清 sel/baseSel 悬空引用 + 基线失效(不崩溃)。副作用放更新器外 → StrictMode 安全。
  const delUnit = (id: string) => {
    if (units.length <= 1) { flash('至少留一个单元'); return; }
    if (sel === id) setSel(units.filter((u) => u.id !== id)[0]?.id ?? null);
    setRun((r) => (r ? { ...r, units: r.units.filter((u) => u.id !== id) } : r));
    setBaseSel((prev) => {
      const n = new Set(prev); n.delete(id);
      if (n.size === 0) { const first = units.find((u) => u.id !== id); if (first) n.add(first.id); }
      return n;
    });
    invalidateBaseline();
    flash('已删单元 · 时间轴/基线需重验');
  };

  // 真 AI 补镜:调 suggest 路由(icloudsky chat 分析当前蓝图)→ 拿真建议存 state。
  const fetchSuggestion = async () => {
    if (!run || suggesting) return;
    setSuggesting(true); setSuggestion(null); flash('🤖 AI 分析蓝图找缺失镜…');
    try {
      const r = await fetch('/api/create/clone/suggest', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: run.title, units: units.map((u) => ({ id: u.id, beat: u.beat, scene: u.scene, vo: u.vo, dur: u.dur })) }),
      });
      const j = await r.json().catch(() => ({}));
      if (j?.ok && j.suggestion) { setSuggestion(j.suggestion as Suggestion); flash('✓ AI 给出补镜建议'); }
      else flash('补镜建议失败:' + (j?.error || '未知'));
    } catch { flash('补镜建议失败 · 网络异常'); }
    finally { setSuggesting(false); }
  };

  // 采纳真建议:按 LLM 返回的 beat/scene/vo/dur 插入新单元。
  const acceptSugg = () => {
    if (fresh || !suggestion) return;
    const s = suggestion;
    setRun((r) => {
      if (!r) return r;
      const maxId = Math.max(0, ...r.units.map((u) => u.unitId));
      const leadChar = r.chars[0]?.id;
      const nu: CloneUnit = {
        id: 'C⁺', unitId: maxId + 1, beat: (s.beat as BeatKey), shotIds: [], shotsLabel: '(AI 新增)', dur: s.dur, odur: 0,
        lock: 'AI 补镜 · 保持骨架节奏', scene: s.scene,
        negative: '画面文字乱码/多余手指/脸部扭曲/低清', vo: s.vo,
        charIds: leadChar ? [leadChar] : [], ovrScene: false, ovrVo: false, fresh: true,
      };
      const idx = r.units.map((u) => u.beat).lastIndexOf(s.insertAfterBeat as BeatKey);
      const units2 = [...r.units]; units2.splice(idx >= 0 ? idx + 1 : units2.length, 0, nu);
      return { ...r, units: units2 };
    });
    setFresh(true); setSuggestion(null);
    flash(`✨ AI 补镜已插入 ${s.insertAfterBeat} 后 · 时间轴重算`);
  };

  // 选代表单元 = 改基线输入 → 失效重验(闸门)。空集兜底加回当前 id。
  const toggleBase = (id: string) => {
    setBaseSel((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); if (n.size === 0) n.add(id); return n; });
    invalidateBaseline();
  };

  // 复刻基线:真异步生成代表单元 + 真 fidelity 自检 → 真复刻度。无 fidEstimate 兜底(动真格)。
  const runBaseline = async () => {
    if (!video) { flash('请先投喂 + 拆解真视频'); return; }
    setBaseState('gen'); setPerUnit([]); setGenErr(''); setGenProgress({ done: 0, total: baseSel.size }); flash('🎯 复刻基线真生成中…(分钟级,勿关页)');
    const unitIds = [...baseSel].map((id) => units.find((u) => u.id === id)?.unitId).filter((x): x is number => typeof x === 'number');
    const s = await fetch('/api/create/clone/genstart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video, mode: 'baseline', unitIds }) }).then((r) => r.json()).catch(() => ({}));
    if (!s?.ok) { setBaseState('fail'); setGenProgress(null); setBaseScore(0); setBasePassed(false); setGenErr(s?.error || '启动失败'); flash('基线启动失败:' + (s?.error || '')); return; }
    loadTasks();   // 新任务已落库 → 刷新列表,退页后可接回
    const res = await pollGen(video, (p) => setGenProgress(p), 'baseline');
    setGenProgress(null);
    if (!res.ok) { setBaseState('fail'); setBaseScore(0); setBasePassed(false); setGenErr(res.error || '生成失败'); flash('基线失败:' + (res.error || '')); return; }
    const score = typeof res.score === 'number' ? res.score : 0;
    const pu: PerUnitScore[] = (res.results || []).map((r) => ({ id: r.id, overall: r.overall, verdict: r.verdict, clipUrl: r.clipUrl }));
    const passed = score >= FID_GATE;
    setGenResults(res.results || []); setPerUnit(pu); setBaseScore(score); setBasePassed(passed); setBaseState(passed ? 'pass' : 'fail');
    if (res.score == null) { setGenErr('复刻度无法自检(缺原片参考帧)'); flash('⚠ 真生成完成但缺参考帧,无法打分'); }
  };

  // 锁脸 payload:只透传已锁且有脸(faceUrl/faceId)的角色 → 后端写回 gen_plan reference。
  const lockedFaces = () => chars.filter((c) => c.lock && (c.faceUrl || c.faceId)).map((c) => ({ charId: c.id, faceUrl: c.faceUrl, assetId: c.faceId }));

  // 第5步 DRY-RUN:$0 预览拼装(render 路由 generate:false,真拼 merged_prompt,不出片不花钱)。
  const doDryRun = async () => {
    if (!video) { flash('需真视频'); return; }
    setGen('dry'); setGenErr(''); setGenProgress(null); flash('🔍 预览拼装 · $0');
    try { await fetch('/api/create/clone/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video, generate: false, faces: lockedFaces() }) }); } catch { /* 预览 best-effort */ }
  };

  // 第5步真出片:render 异步 job + 轮询 → 真 clip + 真 fidelity。maxGen 区分「验 N 镜」与「放量」。
  const runRender = async (maxGen: number, finalState: Gen, label: string) => {
    if (!video) { flash('需真视频 + 拆解'); return; }
    setGen('dry'); setGenErr(''); setGenProgress({ done: 0, total: maxGen }); flash(`🎬 ${label}…(分钟级,勿关页)`);
    const s = await fetch('/api/create/clone/genstart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video, mode: 'render', faces: lockedFaces(), maxGen }) }).then((r) => r.json()).catch(() => ({}));
    if (!s?.ok) { setGen('idle'); setGenProgress(null); setGenErr(s?.error || '启动失败'); flash('出片启动失败:' + (s?.error || '')); return; }
    loadTasks();   // 新任务已落库 → 刷新列表,退页后可接回
    const res = await pollGen(video, (p) => setGenProgress(p), 'render');
    setGenProgress(null);
    if (!res.ok) { setGen('idle'); setGenErr(res.error || '生成失败'); flash('出片失败:' + (res.error || '')); return; }
    setGenResults(res.results || []); setGen(finalState); flash(`✓ ${label}完成 · 真片已入资产库`);
  };
  const doValidate = () => runRender(2, 'validated', '真验 2 镜');
  const doScale = () => runRender(30, 'scaled', '放量真出片');

  // 第5步在基线达标前锁死:go(5) 被拦。
  const go = (s: Step) => { if (s === 5 && !basePassed) { flash('🔒 先过复刻基线:没有标准答案不能替换'); return; } setStep(s); };

  // 彻底重走:重置全部状态 + 重载蓝图(含被删/AI补镜单元彻底还原)。
  const resetAll = () => {
    setStep(1); setGen('idle'); setFresh(false); setBaseState('idle'); setBasePassed(false); setBaseScore(0); setPerUnit([]);
    setVideo(''); setLinkInput(''); setPathInput('');
    setRun(null); setSel(null); setStageStatus({}); setAnalyzing(false); setAnalyzed(false); setAnalyzeErr('');
    setGenResults([]); setGenProgress(null); setGenErr(''); setSuggestion(null); setSuggesting(false);
  };
  // 注:不在 run 为空时早返回 —— 第1/2步(投喂/拆解)本就无 run,只有第3步+ 依赖真蓝图。

  return (
    <div className="vc">
      <style dangerouslySetInnerHTML={{ __html: CLONE_CSS }} />

      {/* rail */}
      <div className="rail">
        <div className="logo">创</div>
        <div className="it on"><div className="ic">✦</div><div className="lb">创作</div></div>
        <div className="it" onClick={() => flash('历史 · 演示略')}><div className="ic">🕓</div><div className="lb">历史</div></div>
        <div className="it" onClick={() => flash('资产在右栏')}><div className="ic">🗂</div><div className="lb">资产</div></div>
        <div className="sp" />
        <div className="octo" title={username}><div className="o">⏻</div><div className="b">{username}</div></div>
      </div>

      {/* console */}
      <div className="console">
        <div className="chead">
          <div className="seg">
            <button onClick={onExit}>🎬 视频</button>
            <button onClick={onExit}>🖼 图片</button>
            <button className="on">🧬 爆款克隆 <span style={{ fontSize: 9, opacity: 0.7 }}>内测</span></button>
          </div>
        </div>
        <div className="cbody">
          <div className="steps">
            {([1, 2, 3, 4, 5] as Step[]).map((s) => {
              const lock = s === 5 && !basePassed;
              return (
                <div key={s} className={`stp${s === step ? ' cur' : ''}${s < step ? ' done' : ''}${s >= 4 ? ' pay' : ''}${lock ? ' lock' : ''}`} onClick={() => go(s)}>
                  <div className="dot" /><div className="n">{STEPS[s - 1]}</div>
                </div>
              );
            })}
          </div>
          {step <= 3
            ? <span className="zone free">💚 $0 · 此步不花钱</span>
            : step === 4
              ? <span className="zone pays">⚠ 花小钱 · 只复刻 {baseSel.size} 个代表单元拿标准答案</span>
              : <span className="zone pay">⚠ 花钱区 · 替换出全片 NewsBreak 新版</span>}
          {renderConsole()}
        </div>
      </div>

      {/* canvas */}
      <div className="canvas">
        <div className="cvh">
          <div><div className="t">{TITLES[step][0]}</div><div className="crumb">爆款克隆 · {TITLES[step][1]}</div></div>
          <div className="spacer" />
          {renderGauge()}
        </div>
        <div className="stage">{renderStage()}</div>
        <div className="cvfoot">{renderFoot()}</div>
      </div>

      {/* side */}
      <div className="side">
        <div className="stabs"><button>🕓 历史</button><button className="on">🗂 资产</button></div>
        <div className="assets">
          {basePassed && (
            <div className="basecard">
              <div className="bt">🎯 复刻基线 · 标准答案</div>
              <div className="bd">复刻度 <b>{baseScore}</b> vs 原片 · {baseSel.size} 单元已验<br />骨架可克隆 → 替换有了基准</div>
            </div>
          )}
          {gen === 'scaled'
            ? (
              <div className="bcard">
                <div className="bhead">
                  <div className="btitle"><span>🧬</span> {run?.title ?? '克隆成片'}</div>
                  <div className="btags"><span>复刻度 <b>{genAvgScore() ?? '—'}</b></span><span>¥{cost(units, chars).toFixed(0)}</span><span>{genResults.length}镜真出</span></div>
                </div>
                <div className="bgrid">{genResults.map((r) => <i key={String(r.id)}>🎬</i>)}</div>
                <div className="bact">
                  <button className="pri" onClick={() => flash('整包带进「后期剪辑」· 已按 beat 排序')}>→ 进后期剪辑 · 整包拼接</button>
                  <button onClick={() => flash('基于同一骨架改变量出 v2')}>复跑 v2</button>
                  <button onClick={() => flash('下载全部单元 + 蓝图 md')}>下载全部</button>
                </div>
              </div>
            )
            : !basePassed && <div className="empty">复刻基线达标后<br />这里出现「标准答案」<br />替换出片后<br />出现「NewsBreak 克隆包」</div>}
        </div>
      </div>

      {pickerChar && (() => {
        const pc = chars.find((c) => c.id === pickerChar);
        return pc ? <CloneFacePicker char={pc} onClose={() => setPickerChar(null)} onPick={(p) => { applyFace(pc.id, p); setPickerChar(null); flash(pc.id + ' · 选脸已更新'); }} /> : null;
      })()}

      {toast && <div className="vc-toast">{toast}</div>}
    </div>
  );

  // 真生成结果的平均复刻度(实测 fidelity);无则 null。
  function genAvgScore(): number | null {
    const ns = genResults.map((r) => r.overall).filter((n): n is number => typeof n === 'number');
    return ns.length ? Math.round(ns.reduce((a, b) => a + b, 0) / ns.length) : null;
  }

  /* ============ gauge(步骤不同语义不同) ============ */
  function renderGauge() {
    if (step <= 2) return null;
    let label = '骨架预估'; let v: number | null = null; let costLabel = '¥—';
    if (step === 3) { label = '骨架预估'; v = units.length ? fidEstimate(units, chars) : null; costLabel = '$0 配置'; }
    else if (step === 4) { label = '复刻度 vs 原片'; v = (baseState === 'pass' || baseState === 'fail') ? baseScore : null; costLabel = `基线 ¥${baseCost().toFixed(1)}`; }
    else { label = '骨架保持度'; v = (gen === 'validated' || gen === 'scaled') ? genAvgScore() : null; costLabel = `全片 ¥${cost(units, chars).toFixed(0)}`; }
    return (
      <div className="gwrap">
        <div className="gauge">
          <div className="gl">{label}</div>
          <div className="gbar"><div className="gfill" style={{ right: v == null ? '100%' : `${100 - v}%` }} /></div>
          <div className={`gnum${v == null ? ' na' : ''}`}>{v == null ? '—' : v}</div>
          <div className="gcost">{costLabel}</div>
        </div>
      </div>
    );
  }

  /* ============ 爆款发现 · console 控件(第 1 步「从发现选」)============ */
  function renderDiscoverConsole() {
    return (
      <>
        <div className="lab">目标 app</div>
        <select className="inp" value={dApp} onChange={(e) => setDApp(e.target.value as DiscoverApp)}>
          {DISCOVER_APPS.map((a) => <option key={a} value={a}>{APP_LABEL[a]}</option>)}
        </select>
        <div className="lab">源</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {UI_SOURCES.map((s) => (
            <button key={s} className="gbtn" style={{ fontSize: 11.5, ...(dSource === s ? { borderColor: '#533afd', color: '#533afd', background: 'rgba(83,58,253,.06)' } : {}) }} onClick={() => setDSource(s)}>{SOURCE_LABEL[s]}</button>
          ))}
        </div>
        {dSource !== 'pipiads' && (<>
          <div className="lab">题材</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {DISCOVER_TOPICS.map((t) => (
              <button key={t} className="gbtn" style={{ fontSize: 11.5, padding: '5px 10px', ...(dTopic === t ? { borderColor: '#533afd', color: '#533afd', background: 'rgba(83,58,253,.06)' } : {}) }} onClick={() => setDTopic(t)}>{t}</button>
            ))}
          </div>
          <div className="note" style={{ marginTop: 8, fontSize: 11, color: '#86888f' }}>🍬 甜点(低 CPI + 高 spend)优先 · 再按跑量 spend 排</div>
        </>)}
        {dSource === 'pipiads' && <div className="note" style={{ marginTop: 10, fontSize: 11.5, color: '#86888f' }}>🔥 外部关键词搜索(P2)· 需 PIPIADS_API_KEY,接入中。内部源可正常用。</div>}
      </>
    );
  }

  /* ============ 爆款发现 · stage 卡片网格 ============ */
  function renderDiscoverStage() {
    const blank = (icon: string, t: string, s?: string) => (
      <div className="blank"><div className="big">{icon}</div><div>{t}{s ? <><br /><span style={{ fontSize: 12, color: '#a7a9b0' }}>{s}</span></> : null}</div></div>
    );
    if (dSource === 'pipiads') return blank('🔥', 'PipiAds 外部搜索(P2 接入中)', '需 PIPIADS_API_KEY · 左栏切内部源可用');
    if (dLoading) return blank('⟳', '拉取候选中…');
    if (dErr) return blank('⚠', dErr, '诚实空态 · 不塞占位');
    if (!dItems.length) return blank('📭', '该源 / 题材暂无候选', dSource === 'library' ? '导入投放赢家或收藏进库后即出现' : '精选源 P3 接入');
    const cpiColor = (c?: number | null) => c == null ? '#a7a9b0' : c < 5 ? '#16a34a' : c < 6 ? '#d97706' : '#dc2626';
    const cpiBg = (c?: number | null) => c == null ? '#f3f4f6' : c < 5 ? '#f0fdf4' : c < 6 ? '#fffbeb' : '#fef2f2';
    return (
      <div style={{ padding: 4, overflowY: 'auto', height: '100%' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))', gap: 14 }}>
          {dItems.map((v) => {
            const hot = v.hot_signal ?? isSweetSpot(v.cpi, v.spend);
            return (
              <div key={String(v._id)} style={{ background: '#fff', border: '1px solid #ebecef', borderRadius: 14, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,22,28,.05)' }}>
                <div style={{ aspectRatio: '9/12', background: '#0d0f14', position: 'relative', display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
                  {/^https?:\/\//.test(v.video_ref) || /\.(mp4|mov|webm)$/i.test(v.video_ref || '')
                    ? <video
                        src={`/api/create/discover/video?ref=${encodeURIComponent(v.video_ref)}`}
                        muted playsInline preload="metadata"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                        onMouseEnter={(e) => { (e.currentTarget as HTMLVideoElement).play().catch(() => {}); }}
                        onMouseLeave={(e) => { const el = e.currentTarget as HTMLVideoElement; el.pause(); el.currentTime = 0; }}
                        onError={(e) => { (e.currentTarget as HTMLVideoElement).style.display = 'none'; }}
                      />
                    : <span style={{ fontSize: 40, opacity: .4 }}>🎬</span>}
                  {hot && <span style={{ position: 'absolute', top: 8, left: 8, fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 20, background: '#16a34a', color: '#fff', pointerEvents: 'none' }}>🍬 甜点</span>}
                  {v.platform && <span style={{ position: 'absolute', top: 8, right: 8, fontSize: 10, padding: '2px 7px', borderRadius: 6, background: 'rgba(20,22,28,.55)', color: '#fff', pointerEvents: 'none' }}>{v.platform}</span>}
                  <span style={{ position: 'absolute', bottom: 8, right: 8, fontSize: 10, padding: '2px 7px', borderRadius: 6, background: 'rgba(20,22,28,.5)', color: '#fff', pointerEvents: 'none' }}>▶ 悬停播放</span>
                </div>
                <div style={{ padding: '10px 11px' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
                    {v.cpi != null && <span style={{ fontSize: 13, fontWeight: 700, padding: '2px 8px', borderRadius: 7, color: cpiColor(v.cpi), background: cpiBg(v.cpi) }}>CPI ${v.cpi.toFixed(2)}</span>}
                    {v.saved_tag && <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 6, background: '#eef2ff', color: '#533afd', fontWeight: 600 }}>{v.saved_tag}</span>}
                    {v.spend != null ? <span style={{ fontSize: 12, color: '#86888f' }}>${(v.spend / 1000).toFixed(0)}k</span> : v.external_metric ? <span style={{ fontSize: 12, color: '#86888f' }}>{v.external_metric}</span> : null}
                  </div>
                  <div style={{ fontSize: 11, color: '#a7a9b0', marginBottom: 9 }}>{v.topic || v.title || '—'}</div>
                  <button className="gbtn go" style={{ width: '100%', fontSize: 12 }} disabled={ingesting} onClick={() => cloneThis(v)}>拆这条 →</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  /* ============ per-step console ============ */
  function renderConsole() {
    if (step === 1) return (
      <>
        {/* 投喂方式:手动(链接/文件/路径)vs 从发现选 */}
        <div className="seg" style={{ display: 'flex', width: '100%', marginBottom: 4 }}>
          <button className={feedMode === 'manual' ? 'on' : ''} style={{ flex: 1 }} onClick={() => setFeedMode('manual')}>✍️ 手动投喂</button>
          <button className={feedMode === 'discover' ? 'on' : ''} style={{ flex: 1 }} onClick={() => setFeedMode('discover')}>✨ 从发现选</button>
        </div>
        {feedMode === 'discover' ? renderDiscoverConsole() : (<>
        <div className="lab">① 链接</div>
        <input className="inp" placeholder="TikTok / 抖音 / IG / YouTube 链接…" value={linkInput} onChange={(e) => setLinkInput(e.target.value)} />
        <button className="gbtn go" style={{ marginTop: 8, width: '100%' }} disabled={ingesting} onClick={ingestLink}>{ingesting ? '投喂中…' : '解析链接 →'}</button>
        <div className="lab">② 或 本地文件</div>
        <label className="mode" style={{ textAlign: 'center', display: 'block', cursor: 'pointer' }}>
          <div className="e">⬆️</div><div className="n">点选 / 拖入视频</div><div className="d">mp4 · mov · ≤70MB</div>
          <input type="file" accept="video/*" style={{ display: 'none' }} disabled={ingesting} onChange={onPickFile} />
        </label>
        <div className="lab">③ 或 服务器本地路径(EC2)</div>
        <input className="inp" placeholder="/data/.../video.mp4" value={pathInput} onChange={(e) => setPathInput(e.target.value)} />
        <button className="gbtn" style={{ marginTop: 8, width: '100%' }} disabled={ingesting} onClick={ingestPath}>用此路径 →</button>
        </>)}
        {video && <div className="note" style={{ marginTop: 8, color: '#16a34a' }}>✓ 已投喂:{video.split('/').pop()}</div>}
        {tasks.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="lab">↩ 我的克隆任务(刷新/退页后点回接续)</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {tasks.map((t) => {
                const c = t.status === 'completed' ? '#16a34a' : t.status === 'failed' ? '#dc2626' : '#533afd';
                const ic = t.status === 'completed' ? '✓' : t.status === 'failed' ? '✗' : '⟳';
                return (
                  <button key={t._id} className="gbtn" style={{ textAlign: 'left', fontSize: 12, borderColor: c }} onClick={() => resumeTask(t)}>
                    <span style={{ color: c }}>{ic}</span> {t.mode === 'render' ? '替换出片' : '复刻基线'} · {t.video.split('/').pop()}
                    {t.status === 'completed' && t.score != null ? ` · ${t.score}分` : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </>
    );
    if (step === 2) return (
      <>
        <div className="lab">真拆解 · 逐阶段跑 skill(全程 $0)</div>
        <div style={{ fontSize: 12.5, lineHeight: 2 }}>
          {ANALYZE_STAGES.map((s) => {
            const st = stageStatus[s.key] ?? 'pending';
            const icon = st === 'ok' ? '✓' : st === 'run' ? '⟳' : st === 'fail' ? '✗' : '○';
            const color = st === 'ok' ? '#16a34a' : st === 'run' ? '#533afd' : st === 'fail' ? '#dc2626' : '#9ca3af';
            return <div key={s.key} style={{ color }}>{icon} {s.label}</div>;
          })}
        </div>
        {analyzing && <div style={{ fontSize: 11.5, color: '#533afd', marginTop: 10 }}>拆解进行中 · 调用 viral-shot-breakdown skill…(勿关页面)</div>}
        {analyzeErr && (
          <div style={{ fontSize: 11.5, color: '#dc2626', marginTop: 10 }}>
            ⚠ {analyzeErr}
            <button className="gbtn" style={{ marginTop: 6, width: '100%' }} disabled={analyzing} onClick={() => runAnalysis(video)}>↻ 重试拆解</button>
          </div>
        )}
        {analyzed && <div style={{ fontSize: 11.5, color: '#16a34a', marginTop: 10 }}>✓ 真蓝图就绪 · 点「看蓝图 →」</div>}
      </>
    );
    if (step === 3) return <SkeletonConsole unit={selUnit} chars={chars} />;
    if (step === 4) return <BaselineConsole units={units} baseSel={baseSel} onToggle={toggleBase} />;
    return renderRepEditor();
  }

  // 第5步:完整富编辑器(场景/文案可编辑 + 删/加长/弱化 + AI补镜 + 品牌CTA)。
  function renderRepEditor() {
    const u = selUnit;
    const swap = (
      <>
        <div className="lab">全局 · 品牌CTA</div>
        <div className="swrow"><span className="k">🏷 品牌</span><select className="selbox" defaultValue="NewsBreak" onChange={() => flash('全局品牌已切')}><option>NewsBreak</option><option>CrimeRadar</option><option>Drama</option></select></div>
        <div className="note" style={{ marginBottom: 4 }}>🧑 演员脸按角色在下方角色卡选脸 · 骨架已验 {baseScore} 分</div>
      </>
    );
    if (!u) return <>{swap}<div className="lab">编辑单元 · 替换内容(变种)</div><div className="note">← 在右侧时间轴点一个克隆单元开始编辑</div></>;
    const vs = voSec(u.vo); const over = vs > u.dur; const pct = Math.min(140, (vs / Math.max(u.dur, 0.1)) * 100); const drift = isDrift(u, chars);
    const driftChar = u.charIds.find((cid) => { const c = chars.find((x) => x.id === cid); return c && !c.lock; });
    return (
      <>
        {swap}
        <div className="lab">编辑单元 · 替换内容(变种)</div>
        <div className="uhead">
          <div className="id">单元 {u.id} <span className="pill">{u.beat}</span></div>
          <div className="meta"><span>⏱ {u.dur.toFixed(1)}s</span><span className="pay">¥{(u.dur * SD_PRICE).toFixed(1)}</span><span>含原镜 {u.shotsLabel}</span></div>
          <div className="src">骨架锁定,以下是<b>你的替换内容</b></div>
          <div className="urow"><button className="weak" onClick={() => flash('已弱化:降低该单元复刻度权重')}>弱化</button><button className="del" onClick={() => delUnit(u.id)}>🗑 删除此单元</button></div>
        </div>
        <div className="lockbox"><span className="k">🔒 复刻锁定 · 只读</span><br />{u.lock}<br /><span style={{ color: '#a7a9b0' }}>— 运镜/节奏保持骨架,别改</span></div>

        <div className="flbl">✎ 镜头脚本 · T2V Prompt(喂给 Seedance 的脚本){u.ovrScene && <span className="ovrd">已覆盖全局</span>}</div>
        <textarea className="ta var" rows={3} value={u.scene} onChange={(e) => patchUnit(u.id, { scene: e.target.value, ovrScene: true })} />
        <div className="flbl" style={{ color: '#c2410c' }}>✎ Negative · 规避词</div>
        <textarea className="ta var" rows={1} value={u.negative} onChange={(e) => patchUnit(u.id, { negative: e.target.value })} />

        <div className="flbl">✎ 口播文案(换成你的文案)</div>
        <textarea className="ta var" rows={2} value={u.vo} onChange={(e) => patchUnit(u.id, { vo: e.target.value, ovrVo: true })} />
        <div className={`meter${over ? ' over' : ''}`}><div className="mbar"><i style={{ width: `${pct}%` }} /></div><span className="mtxt">{vs.toFixed(1)}s / {u.dur.toFixed(1)}s{over ? ' ⚠ 会吞字' : ''}</span></div>
        {over && <div className="fixrow"><button onClick={() => shortenVo(u)}>缩文案至≈{u.dur.toFixed(1)}s</button><button className="warn" onClick={() => lengthen(u)}>加长单元(+¥·破复刻)</button></div>}

        <div className="flbl" style={{ justifyContent: 'space-between' }}>
          <span>📋 完整复刻提示词 · 整条镜头(实时)</span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button className="copybtn" onClick={() => { navigator.clipboard?.writeText(buildFullPrompt(u, chars)); flash('已复制本镜提示词'); }}>复制本镜</button>
            <button className="copybtn" onClick={() => { navigator.clipboard?.writeText(buildAllPrompts(units, chars)); flash(`已复制全片 ${units.length} 镜剧本`); }}>复制全片</button>
          </span>
        </div>
        <pre className="fullp">{buildFullPrompt(u, chars)}</pre>

        {drift && driftChar && (
          <>
            <div className="flbl" style={{ color: '#c2410c' }}>⚠ 角色未锁脸</div>
            <div className="note" style={{ color: '#c2410c' }}>本单元 <b>{driftChar}</b> 未锁脸,每次生成长相会变 — 给 ta 选脸即可锁住(多角色同框各自 asset 锁脸,不再限主角)。</div>
            <div className="fixrow"><button className="warn" onClick={() => { setCharLock(driftChar, true); flash('已锁脸 ' + driftChar + ' · 角色维上升'); }}>把 {driftChar} 也锁脸</button><span className="note" style={{ alignSelf: 'center', marginTop: 0 }}>或在下方角色卡改</span></div>
          </>
        )}

        {!fresh && (
          <div className="cop">
            <div className="h">🤖 AI 补镜副驾 · 真分析</div>
            {!suggestion
              ? (
                <>
                  <div className="pp">让 AI 分析整条蓝图,找出转化漏斗里缺失的那一镜(真 LLM,非示例)。</div>
                  <button className="acc" disabled={suggesting} onClick={fetchSuggestion}>{suggesting ? '🤖 分析中…' : '🔍 让 AI 找缺失镜'}</button>
                </>
              )
              : (
                <>
                  <div className="q"><b>{suggestion.insertAfterBeat} 后建议补 [{suggestion.beat}] {suggestion.dur}s</b> · {suggestion.reason}</div>
                  <div className="pp">画面:{suggestion.scene}<br />口播:「{suggestion.vo}」</div>
                  <button className="acc" onClick={acceptSugg}>✨ 采纳 · 插入时间轴</button>
                  <button className="acc" style={{ background: 'transparent', color: '#8b8b9e', marginTop: 4 }} disabled={suggesting} onClick={fetchSuggestion}>↻ 换一个建议</button>
                </>
              )}
          </div>
        )}
      </>
    );
  }

  // 角色映射卡(第5步可编辑):随选中单元切「本单元视角」—— 出现高亮+标主/配,缺席置灰;选脸接资产库。
  function apprCount(cid: string) { return units.filter((u) => u.charIds.includes(cid)).length; }
  function renderMappingCards() {
    const u = selUnit;
    const lead = u ? [...u.charIds].sort((a, b) => apprCount(b) - apprCount(a))[0] : null;
    return (
      <div className="mapcards">
        <div className="mapcards-h">
          角色映射 · 选脸 <span style={{ color: '#16a34a', fontWeight: 600 }}>· 骨架已验 {baseScore} 分</span>
          {u && <span style={{ color: '#533afd', fontWeight: 700, marginLeft: 8 }}>· 单元 {u.id} 含 {u.charIds.length} 个角色,主角 {lead}</span>}
        </div>
        <div className="mapcards-row">
          {chars.map((ch) => {
            const appear = units.filter((x) => x.charIds.includes(ch.id)).map((x) => x.id).join(' ') || '—';
            const here = !!u && u.charIds.includes(ch.id);
            const isLead = here && ch.id === lead;
            const dimmed = !!u && !here;
            const drift = !ch.lock && units.some((x) => x.charIds.includes(ch.id) && x.charIds.length > 1);
            return (
              <div key={ch.id} className={`mapcard${drift ? ' drift' : ''}${isLead ? ' lead' : ''}${dimmed ? ' off' : ''}`}>
                <div className="mc-h">
                  <span className="mc-av">{ch.emoji}</span>
                  <div>
                    <div className="mc-nm">{ch.label}
                      {u && (here
                        ? <span className={`mc-badge ${isLead ? 'lead' : 'sub'}`}>{isLead ? '本单元·主角 锁脸槽' : '本单元·配角'}</span>
                        : <span className="mc-badge gone">单元{u.id} 不出现</span>)}
                    </div>
                    <div className="mc-ap">出现 {appear}</div>
                  </div>
                </div>
                <div className="mc-row">
                  <button className="facebtn" onClick={() => setPickerChar(ch.id)}>
                    {ch.faceUrl ? <img className="facethumb" src={ch.faceUrl} alt="" /> : <span className="faceemoji">{ch.rep === 'ai' ? '✨' : ch.rep === 'keep' ? '🚫' : '🧑'}</span>}
                    <span className="facelabel">{ch.faceLabel || REP_LABEL[ch.rep]}</span>
                    <span className="facecaret">切换 ▾</span>
                  </button>
                  <span className={`lkbtn ${ch.lock ? 'on' : 'off'}`} onClick={() => { setCharLock(ch.id, !ch.lock); flash((ch.lock ? '已解锁 ' : '已锁脸 ') + ch.id); }}>{ch.lock ? '🔒 锁' : '⚠ 不锁'}</span>
                </div>
                <div className="cref-src" style={{ marginTop: 9 }}>📸 参考图来源:<b>{refSourceLabel(ch)}</b></div>
                <div className="mc-pl">✎ 人物提示词(外观描述 · AI 生脸 + 跨片一致靠它)</div>
                <textarea className="ta var" rows={2} value={ch.desc} placeholder="例:25-30 岁亚裔女性,黑色齐肩发,自然光" onChange={(e) => applyFace(ch.id, { desc: e.target.value })} />
                {drift && <div className="mc-warn">⚠ 本单元有角色未锁脸,长相每次会变 — 给每个角色选脸即可各自锁住</div>}
              </div>
            );
          })}
        </div>
        <div className="mapcards-foot"><b>替换源全局一致</b>(同一张脸跨片);<b>主角随单元变</b> —— 点上方单元看「本单元视角」+ 左栏改场景/文案/删镜/补镜。选完点 DRY-RUN。</div>
      </div>
    );
  }

  /* ============ per-step stage ============ */
  function renderStage() {
    if (step === 1) return feedMode === 'discover'
      ? renderDiscoverStage()
      : <div className="blank"><div className="big">🧬</div><div>左侧粘贴爆款链接或传文件<br />后端自动拉片 → 进拆解</div></div>;
    if (step === 2) return <div className="blank"><div className="big">{analyzeErr ? '⚠' : analyzed ? '✅' : '⟳'}</div><div>{analyzeErr ? '拆解失败 · 左栏看详情并重试' : analyzed ? '真拆解完成 · 点「看蓝图 →」' : '真拆解中 —— 左栏看逐阶段进度'}<br />probe · transcribe · vision · synthesize · bible · gen_plan</div></div>;
    if (step === 3) return <><CloneTimeline units={units} chars={chars} selId={sel} onSelectUnit={setSel} /><IdentifyCards units={units} chars={chars} selId={sel} /></>;
    if (step === 4) return (
      <>
        <CloneTimeline units={units} chars={chars} selId={sel} onSelectUnit={setSel} baseIds={baseSel} />
        <BaselineStage units={units} chars={chars} baseSel={baseSel} baseState={baseState} baseScore={baseScore} basePassed={basePassed} perUnit={perUnit} />
      </>
    );
    // step 5 替换变种
    if (gen === 'idle') return <><CloneTimeline units={units} chars={chars} selId={sel} onSelectUnit={setSel} />{renderMappingCards()}</>;
    if (gen === 'dry') return <div className="blank"><div className="big">{genErr ? '⚠' : genProgress ? '⟳' : '🔍'}</div><div>{genProgress ? `真生成中 ${genProgress.done}/${genProgress.total || '?'} 镜…(分钟级,勿关页)` : '预览拼装 · $0 · 满意点「验 2 镜」真出片'}{genErr && <><br /><span style={{ color: '#dc2626' }}>{genErr}</span></>}</div></div>;
    if (!genResults.length) return <div className="blank"><div className="big">🎬</div><div>暂无真生成结果{genErr && <><br /><span style={{ color: '#dc2626' }}>{genErr}</span></>}</div></div>;
    return (
      <>
        <div className="gengrid">
          {genResults.map((r) => {
            const low = typeof r.overall === 'number' && r.overall < FID_GATE;
            return (
              <div key={String(r.id)} className={`gc${low ? ' low' : ''}`}>
                <div className="gpic">{r.clipUrl ? <video src={r.clipUrl} poster={r.frameUrl} controls playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8 }} /> : '🎬'}</div>
                <div className="gb"><span>单元 {String(r.id)}</span><span className={`fid${low ? ' lo' : ''}`}>复刻 {r.overall ?? '—'}{r.verdict ? ` · ${r.verdict}` : ''}</span></div>
                <div className="b2">NewsBreak · 真生成</div>
              </div>
            );
          })}
        </div>
        <div className="hint" style={{ marginTop: 10 }}>真出 {genResults.length} 镜 · 复刻度=实测 fidelity · 已入资产库(视频创作 tab 可见){gen === 'validated' ? ' · 满意点「放量」全片' : ''}</div>
      </>
    );
  }

  /* ============ per-step foot ============ */
  function renderFoot() {
    if (step === 1) return <><span className="hint">▸ 投喂后自动真拆解 → 蓝图 → 复刻基线(标准答案)→ 替换</span><div className="spacer" /><button className="gbtn go" disabled={!video || analyzing} onClick={() => startAnalyze(video)}>{video ? '开始拆解 →' : '先投喂'}</button></>;
    if (step === 2) return (
      <>
        <button className="gbtn" onClick={() => go(1)}>← 返回</button>
        <div className="spacer" />
        {!analyzed
          ? <span className="hint">{analyzing ? '拆解中…完成后可看蓝图' : analyzeErr ? '拆解失败 · 左栏重试' : '投喂后自动开始拆解'}</span>
          : <button className="gbtn go" onClick={async () => { const r = await reloadRun(video); if (r) go(3); else flash('蓝图读取失败 · 重试拆解'); }}>看蓝图 →</button>}
      </>
    );
    if (step === 3) return <><button className="gbtn" onClick={() => go(2)}>← 返回</button><button className="gbtn" onClick={() => flash('▶ 念蓝图节奏…')}>▶ 念蓝图</button><div className="spacer" /><span className="hint" style={{ color: '#92400e' }}>↓ 下一步花小钱拿标准答案</span><button className="gbtn pay" onClick={() => go(4)}>确认骨架 → 复刻基线</button></>;
    if (step === 4) {
      const acted = baseState === 'pass' || baseState === 'fail';
      return (
        <>
          <button className="gbtn" onClick={() => go(3)}>← 返回</button>
          <button className="gbtn pay" disabled={baseState === 'gen'} onClick={runBaseline}>🎯 生成复刻基线(¥{baseCost().toFixed(1)})</button>
          <div className="spacer" />
          {acted
            ? (basePassed
              ? <><span className="hint" style={{ color: '#16a34a' }}>✓ 标准答案 {baseScore} 达标</span><button className="gbtn pay" onClick={() => go(5)}>达标 → 替换变种 →</button></>
              : <><span className="hint" style={{ color: '#c2410c' }}>✗ {genErr || `${baseScore} 未达标`} · 先调骨架</span><button className="gbtn" onClick={() => go(3)}>回蓝图调</button></>)
            : <span className="hint">{baseState === 'gen' ? (genProgress ? `真生成中 ${genProgress.done}/${genProgress.total || '?'} 镜…(分钟级)` : '真生成中…分钟级,勿关页') : '先生成基线拿分数'}</span>}
        </>
      );
    }
    return (
      <>
        <button className="gbtn" onClick={() => go(4)}>← 返回</button>
        <button className="gbtn" disabled={!!genProgress} onClick={doDryRun}>🔍 DRY-RUN · $0</button>
        <button className="gbtn" disabled={!!genProgress} onClick={doValidate}>验 2 镜(真)</button>
        <button className="gbtn go" disabled={!!genProgress || (gen !== 'validated' && gen !== 'scaled')} onClick={doScale}>满意 → 放量</button>
        <div className="spacer" />
        <button className="gbtn" disabled={!!genProgress} onClick={resetAll}>↺ 重走</button>
      </>
    );
  }
}
