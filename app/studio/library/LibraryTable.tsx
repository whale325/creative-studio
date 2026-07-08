'use client';

// 剧本库 Linear 风格表格 — 全库管理视图。
// 9 列默认: 主题 / 题材组 / 卖点 / 公式 / 拍摄 / 包装 / 变体数 / 创建人 / 操作
// 4 维筛选: 题材组 / 卖点 / app / 创建人
// 编辑: 6 维 enum = inline dropdown 单击改; 长文本 (hook/impact/proof/cta/topic/shared_with) = ✏️ Modal
// 数据: GET /api/studio/scripts (现成,含权限); PATCH /api/studio/scripts/[id] (扩展接受 variants/6维)

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  HOOK_LABELS, HOOK_KEYS,
  FILMING_LABELS, FILMING_KEYS,
  PACKAGING_LABELS, PACKAGING_KEYS,
  STRUCTURE_LABELS, STRUCTURE_KEYS,
  SELLPOINT_LABELS, SELLPOINT_KEYS,
  TOPIC_GROUPS,
  type AppKey, type HookKey, type ToneKey, type ScriptVariant,
  type FilmingKey, type PackagingKey, type StructureKey, type SellpointKey,
} from '@/lib/studio/types';

type LibItem = {
  _id: string;
  topic: string;
  app: AppKey;
  duration: number;
  tone: ToneKey;
  genres: HookKey[];
  variants: ScriptVariant[];
  created_by: string;
  shared_with?: string[];
  created_at: string;
};

const TONES: { key: ToneKey; label: string }[] = [
  { key: 'urgent', label: '紧迫' }, { key: 'suspense', label: '悬念' },
  { key: 'direct', label: '直给' }, { key: 'empathy', label: '共情' }, { key: 'contrast', label: '反差' },
];

/**
 * 把变体的 4 维 reduce 成一行展示:第一条变体的字段优先,如果整批一致返回单值,
 * 否则返回 `(混合 N)` 提示。让 inline edit 可以"批量改"或者"点开 modal 单条改"。
 */
function reduceVariantField<K extends keyof ScriptVariant>(
  variants: ScriptVariant[], key: K,
): { value: ScriptVariant[K] | undefined; mixed: boolean; count: number } {
  if (variants.length === 0) return { value: undefined, mixed: false, count: 0 };
  const first = variants[0][key];
  const distinct = new Set(variants.map(v => v[key] ?? ''));
  return { value: first, mixed: distinct.size > 1, count: distinct.size };
}

/**
 * 推断剧本所属的 7 类题材组 — 通过第一条变体的 sellpoint + hook 反查 TOPIC_GROUPS
 * 中的默认匹配项。老数据无 sellpoint/filming 时回退到 hook 匹配。
 */
function inferTopicGroup(item: LibItem): typeof TOPIC_GROUPS[number] | null {
  const first = item.variants[0];
  if (!first) return null;
  // 优先按 sellpoint + filming 联合匹配
  const byBoth = TOPIC_GROUPS.find(g =>
    g.sellpointDefault === first.sellpoint && g.hookDefault === first.genre,
  );
  if (byBoth) return byBoth;
  // 次选 sellpoint
  const bySell = first.sellpoint && TOPIC_GROUPS.find(g => g.sellpointDefault === first.sellpoint);
  if (bySell) return bySell;
  // 兜底 hook
  return TOPIC_GROUPS.find(g => g.hookDefault === first.genre) || null;
}

// ── 剧本导出(纯前端:数据已在内存,权限已由 GET /api/studio/scripts 校验)──
// 三格式:csv(扁平,每变体一行,带 BOM 供 Excel 认中文)/ json(原始结构) / md(可读)。
function csvCell(s: unknown): string {
  const v = s == null ? '' : String(s);
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
const EXPORT_COLS = ['topic', 'app', 'duration', 'tone', 'created_by', 'created_at',
  'variant_id', 'genre', 'badge',
  'hook', 'hook_zh', 'impact', 'impact_zh', 'proof', 'proof_zh', 'cta', 'cta_zh',
  'shots', 'filming', 'packaging', 'structure', 'sellpoint', 'format', 'emotion_arc'] as const;
function scriptsToCSV(items: LibItem[]): string {
  const rows = [EXPORT_COLS.join(',')];
  for (const it of items) {
    const vs = it.variants.length ? it.variants : [null as any];
    for (const v of vs) {
      rows.push([it.topic, it.app, it.duration, it.tone, it.created_by, it.created_at,
        v?.id, v?.genre, v?.badge,
        v?.hook, v?.hook_zh, v?.impact, v?.impact_zh, v?.proof, v?.proof_zh, v?.cta, v?.cta_zh,
        v?.shots, v?.filming, v?.packaging, v?.structure, v?.sellpoint, v?.format, v?.emotion_arc].map(csvCell).join(','));
    }
  }
  return '﻿' + rows.join('\n');
}
function scriptsToMD(items: LibItem[]): string {
  const out: string[] = [];
  for (const it of items) {
    out.push(`## ${it.topic || '未命名'}\n\n- App: ${it.app} · 时长 ${it.duration}s · 语气 ${it.tone} · 创建人 ${it.created_by}\n`);
    it.variants.forEach((v, i) => {
      out.push(`### 变体 ${i + 1} · ${v.genre}${v.badge ? ' · ' + v.badge : ''}\n`);
      const bi = (en: string, zh?: string) => `${en}${zh ? `\n  - 🇨🇳 ${zh}` : ''}`;
      out.push(`- **Hook**: ${bi(v.hook, v.hook_zh)}\n- **Impact**: ${bi(v.impact, v.impact_zh)}\n- **Proof**: ${bi(v.proof, v.proof_zh)}\n- **CTA**: ${bi(v.cta, v.cta_zh)}\n${v.emotion_arc ? `- **情绪曲线**: ${v.emotion_arc}\n` : ''}- 镜头数: ${v.shots}${v.format ? ' · 体裁 ' + v.format : ''}${v.structure ? ' · 公式 ' + v.structure : ''}${v.sellpoint ? ' · 卖点 ' + v.sellpoint : ''}${v.filming ? ' · 拍摄 ' + v.filming : ''}${v.packaging ? ' · 包装 ' + v.packaging : ''}\n`);
    });
    out.push('\n---\n');
  }
  return out.join('\n');
}
function downloadScripts(items: LibItem[], format: 'csv' | 'json' | 'md', stamp: string) {
  if (!items.length) return;
  const m = {
    csv: { body: scriptsToCSV(items), mime: 'text/csv;charset=utf-8', ext: 'csv' },
    json: { body: JSON.stringify(items, null, 2), mime: 'application/json;charset=utf-8', ext: 'json' },
    md: { body: scriptsToMD(items), mime: 'text/markdown;charset=utf-8', ext: 'md' },
  }[format];
  const blob = new Blob([m.body], { type: m.mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `scripts_${items.length}_${stamp}.${m.ext}`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function LibraryTable({ isAdmin, username }: { isAdmin: boolean; username: string }) {
  const [items, setItems] = useState<LibItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // 筛选
  const [filterGroup, setFilterGroup] = useState<string>('');         // 题材组 id
  const [filterSell, setFilterSell] = useState<string>('');           // sellpoint key
  const [filterApp, setFilterApp] = useState<string>('');             // 'newsbreak' | 'local-all'
  const [filterCreator, setFilterCreator] = useState<string>('');     // username
  const [search, setSearch] = useState('');

  // Modal 状态 — 长文本编辑
  const [editing, setEditing] = useState<LibItem | null>(null);

  // 列可见性切换 (默认: 核心 6 + 3 维, 时间隐藏)
  const [showCols, setShowCols] = useState({
    structure: true, filming: true, packaging: true,
    created_at: false, app: false,
  });

  const reload = useCallback(async () => {
    setLoading(true); setErr(null);
    try {
      const r = await fetch('/api/studio/scripts', { cache: 'no-store' });
      if (!r.ok) throw new Error(`${r.status}`);
      const d = await r.json();
      setItems(Array.isArray(d?.items) ? d.items : []);
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const creators = useMemo(() => [...new Set(items.map(i => i.created_by))].sort(), [items]);

  const filtered = useMemo(() => {
    return items.filter(it => {
      if (filterApp && it.app !== filterApp) return false;
      if (filterCreator && it.created_by !== filterCreator) return false;
      if (filterSell) {
        const has = it.variants.some(v => v.sellpoint === filterSell);
        if (!has) return false;
      }
      if (filterGroup) {
        const g = inferTopicGroup(it);
        if (g?.id !== filterGroup) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${it.topic} ${it.variants.map(v => v.hook).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filterApp, filterCreator, filterSell, filterGroup, search]);

  /**
   * 批量改一个剧本下所有变体的某个 enum 字段 (常见操作: 一键把整批的公式从
   * crisis 改成 first-person)。直接发 PATCH variants 全量覆盖。
   */
  async function patchAllVariantsField<K extends keyof ScriptVariant>(
    item: LibItem, key: K, value: ScriptVariant[K] | undefined,
  ) {
    const nextVariants = item.variants.map(v => ({
      ...v,
      ...(value === undefined ? { [key]: undefined } : { [key]: value }),
    }));
    return patchScript(item._id, { variants: nextVariants });
  }

  async function patchScript(id: string, body: Record<string, unknown>) {
    // optimistic update
    setItems(prev => prev.map(it => it._id === id ? { ...it, ...applyPartialClient(it, body) } : it));
    try {
      const r = await fetch(`/api/studio/scripts/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d?.error || `${r.status}`);
      }
      // refetch single source of truth in background
      reload();
    } catch (e: any) {
      setErr(`保存失败: ${e?.message || String(e)}`);
      reload();
    }
  }

  async function deleteScript(id: string, topic: string) {
    if (!confirm(`确认删除「${topic || '未命名'}」?此操作不可撤销。`)) return;
    try {
      const r = await fetch(`/api/studio/scripts/${id}`, { method: 'DELETE' });
      if (!r.ok) throw new Error(`${r.status}`);
      setItems(prev => prev.filter(it => it._id !== id));
    } catch (e: any) {
      setErr(`删除失败: ${e?.message || String(e)}`);
    }
  }

  return (
    <div className="gradient-bg min-h-screen">
      <div className="max-w-[1800px] mx-auto px-6 py-6">
        {/* 顶 banner — 含 tab 入口 */}
        <div className="rounded-xl bg-gradient-to-r from-accent/10 via-accent/5 to-transparent border border-accent/15 px-5 py-4 mb-5 flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-lg font-semibold text-ink tracking-tight">🗂 剧本库 · 全表视图</h1>
            <p className="text-xs text-ink-subtle mt-1">主题 × 卖点 × 公式 × 拍摄 × 包装 全字段管理 · 点单元格改 enum · ✏️ 改长文本</p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <Link href="/studio" className="text-[11px] px-3 py-1.5 rounded-md bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted transition">⚡ 创作中心</Link>
            <span className="text-[11px] px-3 py-1.5 rounded-md bg-accent text-white border border-accent">🗂 全表 (当前)</span>
            <button onClick={reload} className="text-[11px] px-2.5 py-1.5 rounded-md bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted transition" title="刷新">↻</button>
          </div>
        </div>

        {err && (
          <div className="mb-3 text-[12px] px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-between">
            <span>⚠ {err}</span>
            <button onClick={() => setErr(null)} className="text-rose-500 hover:text-rose-900">✕</button>
          </div>
        )}

        {/* 筛选条 — 一行 */}
        <div className="mb-3 bg-surface-1 rounded-xl border border-hairline card-shadow px-4 py-3 flex items-center gap-2 flex-wrap">
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="🔍 搜主题或 hook 文案..."
            className="px-3 py-1.5 rounded-md border border-hairline bg-surface-1 text-[12px] w-56 focus:border-accent focus:bg-white outline-none transition"
          />
          <FilterSelect
            label="题材"
            value={filterGroup} onChange={setFilterGroup}
            options={[{ value: '', label: '全部' }, ...TOPIC_GROUPS.map(g => ({ value: g.id, label: `${g.emoji} ${g.label}` }))]}
          />
          <FilterSelect
            label="卖点"
            value={filterSell} onChange={setFilterSell}
            options={[{ value: '', label: '全部' }, ...SELLPOINT_KEYS.map(k => ({ value: k, label: `${SELLPOINT_LABELS[k].icon} ${SELLPOINT_LABELS[k].label}` }))]}
          />
          <FilterSelect
            label="App"
            value={filterApp} onChange={setFilterApp}
            options={[{ value: '', label: '全部' }, { value: 'newsbreak', label: 'NewsBreak' }, { value: 'local-all', label: 'local-all' }]}
          />
          {isAdmin && creators.length > 1 && (
            <FilterSelect
              label="创建人"
              value={filterCreator} onChange={setFilterCreator}
              options={[{ value: '', label: '全部' }, ...creators.map(u => ({ value: u, label: u }))]}
            />
          )}
          <div className="ml-auto flex items-center gap-2 text-[11px] text-ink-tertiary">
            <span title="导出当前筛选结果">导出 {filtered.length} 条:</span>
            {(['csv', 'json', 'md'] as const).map(f => (
              <button key={f} onClick={() => downloadScripts(filtered, f, new Date().toISOString().slice(0, 10))} disabled={!filtered.length}
                className="px-2 py-0.5 rounded border border-hairline hover:border-accent hover:text-accent disabled:opacity-40 uppercase transition" title={`导出 ${filtered.length} 条剧本为 ${f.toUpperCase()}`}>
                {f}
              </button>
            ))}
            <span className="mx-1 text-hairline">|</span>
            <span>显示列:</span>
            {(['structure', 'filming', 'packaging', 'app', 'created_at'] as const).map(c => (
              <label key={c} className="flex items-center gap-1 cursor-pointer select-none">
                <input type="checkbox" checked={showCols[c]} onChange={e => setShowCols(s => ({ ...s, [c]: e.target.checked }))} className="accent-accent" />
                {{ structure: '公式', filming: '拍摄', packaging: '包装', app: 'App', created_at: '时间' }[c]}
              </label>
            ))}
            <span className="ml-2 px-2 py-0.5 rounded-full bg-surface-2 border border-hairline tabular-nums">
              {filtered.length} / {items.length}
            </span>
          </div>
        </div>

        {/* 表格 */}
        <div className="bg-surface-1 rounded-xl border border-hairline card-shadow overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-surface-2 border-b border-hairline text-ink-tertiary text-[10px] uppercase tracking-wide">
                <tr>
                  <Th>主题</Th>
                  <Th>题材组</Th>
                  <Th>卖点</Th>
                  {showCols.structure && <Th>公式</Th>}
                  {showCols.filming && <Th>拍摄</Th>}
                  {showCols.packaging && <Th>包装</Th>}
                  {showCols.app && <Th>App</Th>}
                  <Th className="text-center">变体</Th>
                  <Th>创建人</Th>
                  {showCols.created_at && <Th>时间</Th>}
                  <Th className="text-right pr-4">操作</Th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={11} className="text-center py-8 text-ink-tertiary text-[11px]">⏳ 加载剧本库…</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={11} className="text-center py-10 text-ink-tertiary">
                    <div className="text-3xl mb-2">🗂</div>
                    <p className="text-[12px]">{items.length === 0 ? '剧本库还是空的。去 /studio 创作中心生成第一条。' : '当前筛选下没有匹配结果。'}</p>
                  </td></tr>
                ) : filtered.map(item => {
                  const group = inferTopicGroup(item);
                  const sellpoint = reduceVariantField(item.variants, 'sellpoint');
                  const structure = reduceVariantField(item.variants, 'structure');
                  const filming = reduceVariantField(item.variants, 'filming');
                  const packaging = reduceVariantField(item.variants, 'packaging');
                  return (
                    <tr key={item._id} className="border-b border-hairline last:border-b-0 hover:bg-surface-2/50 transition group">
                      <td className="px-3 py-2.5 max-w-[200px]">
                        <div className="font-medium text-ink truncate" title={item.topic}>{item.topic || <span className="text-ink-tertiary">未命名</span>}</div>
                        <div className="text-[10px] text-ink-tertiary mt-0.5">{item.duration}s · {TONES.find(t => t.key === item.tone)?.label}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        {group ? <span className="text-[11px]">{group.emoji} {group.label}</span> : <span className="text-ink-tertiary">—</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        <InlineEnum
                          value={sellpoint.mixed ? undefined : sellpoint.value as SellpointKey | undefined}
                          mixed={sellpoint.mixed}
                          options={SELLPOINT_KEYS.map(k => ({ value: k, icon: SELLPOINT_LABELS[k].icon, label: SELLPOINT_LABELS[k].label }))}
                          onChange={v => patchAllVariantsField(item, 'sellpoint', v as SellpointKey | undefined)}
                        />
                      </td>
                      {showCols.structure && (
                        <td className="px-3 py-2.5">
                          <InlineEnum
                            value={structure.mixed ? undefined : structure.value as StructureKey | undefined}
                            mixed={structure.mixed}
                            options={STRUCTURE_KEYS.map(k => ({ value: k, icon: STRUCTURE_LABELS[k].icon, label: STRUCTURE_LABELS[k].label }))}
                            onChange={v => patchAllVariantsField(item, 'structure', v as StructureKey | undefined)}
                          />
                        </td>
                      )}
                      {showCols.filming && (
                        <td className="px-3 py-2.5">
                          <InlineEnum
                            value={filming.mixed ? undefined : filming.value as FilmingKey | undefined}
                            mixed={filming.mixed}
                            options={FILMING_KEYS.map(k => ({ value: k, icon: FILMING_LABELS[k].icon, label: FILMING_LABELS[k].label }))}
                            onChange={v => patchAllVariantsField(item, 'filming', v as FilmingKey | undefined)}
                          />
                        </td>
                      )}
                      {showCols.packaging && (
                        <td className="px-3 py-2.5">
                          <InlineEnum
                            value={packaging.mixed ? undefined : packaging.value as PackagingKey | undefined}
                            mixed={packaging.mixed}
                            options={PACKAGING_KEYS.map(k => ({ value: k, icon: PACKAGING_LABELS[k].icon, label: PACKAGING_LABELS[k].label }))}
                            onChange={v => patchAllVariantsField(item, 'packaging', v as PackagingKey | undefined)}
                          />
                        </td>
                      )}
                      {showCols.app && (
                        <td className="px-3 py-2.5">
                          <span className={`text-[10px] px-1.5 py-0.5 rounded ${item.app === 'newsbreak' ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700'}`}>
                            {item.app === 'newsbreak' ? 'NB' : 'LA'}
                          </span>
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-center tabular-nums">{item.variants.length}</td>
                      <td className="px-3 py-2.5">
                        <span className="text-[11px] text-ink-muted">{item.created_by}</span>
                        {item.shared_with && item.shared_with.length > 0 && (
                          <span className="ml-1 text-[9px] text-accent" title={`分享给:${item.shared_with.join(', ')}`}>· +{item.shared_with.length}</span>
                        )}
                      </td>
                      {showCols.created_at && (
                        <td className="px-3 py-2.5 text-[10px] text-ink-tertiary tabular-nums">{fmtDate(item.created_at)}</td>
                      )}
                      <td className="px-3 py-2.5 text-right">
                        <div className="flex items-center gap-1 justify-end opacity-60 group-hover:opacity-100 transition">
                          <Link href={`/studio?load=${item._id}`} title="去创作中心继续编辑" className="text-[11px] px-2 py-0.5 rounded-md bg-surface-2 hover:bg-accent/10 hover:text-accent border border-hairline text-ink-muted transition">⚡</Link>
                          <button onClick={() => setEditing(item)} title="编辑长文本 (主题/钩子/CTA/分享)" className="text-[11px] px-2 py-0.5 rounded-md bg-surface-2 hover:bg-accent/10 hover:text-accent border border-hairline text-ink-muted transition">✏️</button>
                          <button onClick={() => deleteScript(item._id, item.topic)} title="删除" className="text-[11px] px-2 py-0.5 rounded-md bg-surface-2 hover:bg-rose-50 hover:text-rose-600 border border-hairline text-ink-muted transition">🗑</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <p className="text-[10px] text-ink-tertiary mt-2 leading-relaxed">
          💡 <b>提示</b>:卖点 / 公式 / 拍摄 / 包装 列点击直接改下拉 (批量改这条剧本所有变体)。
          长文本 (主题 / hook / impact / proof / CTA / 分享给谁) 点 ✏️ 弹 Modal 改。
          权限:你能改的 = 自己创建的{isAdmin && ' + 全部 (admin)'}。
        </p>
      </div>

      {/* Modal */}
      {editing && (
        <EditScriptModal
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────
function Th({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <th className={`text-left px-3 py-2 font-semibold ${className}`}>{children}</th>;
}

function FilterSelect({ label, value, onChange, options }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="flex items-center gap-1 text-[11px] text-ink-tertiary">
      <span>{label}:</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="px-2 py-1 rounded-md border border-hairline bg-surface-1 text-[11px] text-ink-muted focus:border-accent outline-none cursor-pointer"
      >
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/**
 * Inline 单元格 enum 编辑 — 点击切换成 <select>,选完自动保存。
 * mixed 状态 (整批变体有多个不同值) 显示 "混合·N",改后批量覆盖。
 */
function InlineEnum<T extends string>({ value, mixed, options, onChange }: {
  value: T | undefined;
  mixed: boolean;
  options: { value: T; icon: string; label: string }[];
  onChange: (v: T | undefined) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <select
        autoFocus
        value={value || ''}
        onChange={e => {
          const v = e.target.value;
          setEditing(false);
          onChange(v === '' ? undefined : v as T);
        }}
        onBlur={() => setEditing(false)}
        className="text-[11px] px-1.5 py-0.5 rounded-md border border-accent bg-white focus:outline-none focus:ring-2 focus:ring-accent/30"
      >
        <option value="">— 留空 —</option>
        {options.map(o => <option key={o.value} value={o.value}>{o.icon} {o.label}</option>)}
      </select>
    );
  }
  if (mixed) {
    return (
      <button onClick={() => setEditing(true)} className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100" title="变体内不一致 — 点击批量统一">
        混合
      </button>
    );
  }
  if (!value) {
    return (
      <button onClick={() => setEditing(true)} className="text-[10px] text-ink-tertiary hover:text-accent" title="点击设值">
        — 设 —
      </button>
    );
  }
  const opt = options.find(o => o.value === value);
  return (
    <button onClick={() => setEditing(true)} className="text-[11px] hover:text-accent" title={`点击改 (当前: ${opt?.label})`}>
      {opt?.icon} {opt?.label}
    </button>
  );
}

function applyPartialClient(item: LibItem, patch: Record<string, unknown>): Partial<LibItem> {
  const out: Partial<LibItem> = {};
  if (typeof patch.topic === 'string') out.topic = patch.topic;
  if (Array.isArray(patch.variants)) out.variants = patch.variants as ScriptVariant[];
  if (typeof patch.app === 'string') out.app = patch.app as AppKey;
  if (typeof patch.tone === 'string') out.tone = patch.tone as ToneKey;
  if (typeof patch.duration === 'number') out.duration = patch.duration;
  if (Array.isArray(patch.shared_with)) out.shared_with = patch.shared_with as string[];
  return out;
}

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('zh-CN', { year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch { return iso.slice(0, 16); }
}

// ───────────────────────────────────────────────────────────────────────────
// EditScriptModal — 长文本 + topic + shared_with 集中改

function EditScriptModal({ item, onClose, onSaved }: {
  item: LibItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [topic, setTopic] = useState(item.topic);
  const [sharedWith, setSharedWith] = useState((item.shared_with || []).join(', '));
  const [variants, setVariants] = useState<ScriptVariant[]>(item.variants);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function updateVariant(idx: number, patch: Partial<ScriptVariant>) {
    setVariants(prev => prev.map((v, i) => i === idx ? { ...v, ...patch } : v));
  }

  async function save() {
    setSaving(true); setErr(null);
    try {
      const shared = sharedWith.split(',').map(s => s.trim()).filter(Boolean);
      const r = await fetch(`/api/studio/scripts/${item._id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic, shared_with: shared, variants }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d?.error || `${r.status}`);
      }
      onSaved();
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-surface-1 rounded-xl border border-hairline card-shadow-lg max-w-4xl w-full max-h-[92vh] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="px-5 py-3 border-b border-hairline flex items-center justify-between bg-gradient-to-r from-accent/5 to-transparent">
          <h2 className="text-sm font-semibold text-ink">✏️ 编辑剧本</h2>
          <button onClick={onClose} className="text-ink-tertiary hover:text-ink text-lg leading-none">✕</button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {err && <div className="text-[12px] px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">⚠ {err}</div>}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="eyebrow mb-1.5">主题</div>
              <input value={topic} onChange={e => setTopic(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-hairline bg-surface-1 text-sm focus:border-accent focus:bg-white outline-none" />
            </div>
            <div>
              <div className="eyebrow mb-1.5">分享给 (逗号分隔 username)</div>
              <input value={sharedWith} onChange={e => setSharedWith(e.target.value)} placeholder="如: zhangsan, lisi" className="w-full px-3 py-2 rounded-lg border border-hairline bg-surface-1 text-sm focus:border-accent focus:bg-white outline-none" />
            </div>
          </div>

          <div className="border-t border-hairline pt-4">
            <div className="eyebrow mb-2">变体 · {variants.length} 条 · 长文本逐条改</div>
            <div className="space-y-4">
              {variants.map((v, i) => (
                <div key={v.id} className="bg-surface-2 rounded-lg border border-hairline p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs font-semibold text-ink">变体 {String.fromCharCode(65 + i)}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent/10 text-accent">{HOOK_LABELS[v.genre]?.icon} {HOOK_LABELS[v.genre]?.label}</span>
                    {v.structure && <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">{STRUCTURE_LABELS[v.structure].icon} {STRUCTURE_LABELS[v.structure].label}</span>}
                    {v.sellpoint && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">{SELLPOINT_LABELS[v.sellpoint].icon} {SELLPOINT_LABELS[v.sellpoint].label}</span>}
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <TextField label="HOOK 0-3s" value={v.hook} onChange={t => updateVariant(i, { hook: t })} />
                    <TextField label="信息冲击" value={v.impact} onChange={t => updateVariant(i, { impact: t })} multiline />
                    <TextField label="紧迫/可信" value={v.proof} onChange={t => updateVariant(i, { proof: t })} multiline />
                    <TextField label="CTA" value={v.cta} onChange={t => updateVariant(i, { cta: t })} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-hairline flex items-center justify-end gap-2 bg-surface-2">
          <button onClick={onClose} disabled={saving} className="text-[12px] px-3 py-1.5 rounded-md bg-surface-1 hover:bg-surface-3 border border-hairline text-ink-muted">取消</button>
          <button onClick={save} disabled={saving} className="text-[12px] px-4 py-1.5 rounded-md bg-accent text-white hover:bg-accent-hover disabled:opacity-60">
            {saving ? '⏳ 保存中…' : '💾 保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

function TextField({ label, value, onChange, multiline }: { label: string; value: string; onChange: (v: string) => void; multiline?: boolean }) {
  return (
    <div>
      <div className="text-[10px] text-ink-tertiary mb-0.5">{label}</div>
      {multiline ? (
        <textarea value={value} onChange={e => onChange(e.target.value)} rows={2}
          className="w-full px-2 py-1.5 rounded-md border border-hairline bg-surface-1 text-[12px] focus:border-accent focus:bg-white outline-none resize-none" />
      ) : (
        <input value={value} onChange={e => onChange(e.target.value)}
          className="w-full px-2 py-1.5 rounded-md border border-hairline bg-surface-1 text-[12px] focus:border-accent focus:bg-white outline-none" />
      )}
    </div>
  );
}
