'use client';

// Shared chat history drawer for all 4 chat apps (agent-poc / studio /
// monitor-ask / dispatch-ask). Slides in from the right edge, lists the
// user's past sessions in this app, lets them load one back into the panel
// or start a fresh conversation.
//
// Wiring expectations on the host page:
//   1. Host owns the `currentSessionId` state + an `onLoadSession(id, messages)`
//      callback that hydrates the panel timeline from the loaded session.
//   2. Host calls `onNewSession()` when the user clicks "✨ 新对话" — should
//      clear the timeline + clear sessionId + clear localStorage entry.
//   3. Host renders the trigger button itself (typically a "📜 历史" pill
//      in the chat panel header) and toggles `open` via a `useState`.
//
// We don't manage the trigger button here to keep host layout flexible.

import { useCallback, useEffect, useMemo, useState } from 'react';

export type ChatApp = 'monitor-ask' | 'dispatch-ask' | 'studio' | 'agent-poc';

interface SessionSummary {
  session_id: string;
  title: string;
  message_count: number;
  last_user_message_preview: string;
  total_tokens: number;
  total_cost_usd: number;
  /** v2026-05-28 · user-defined tags (chat 历史升级为主权数据库 · B 路径) */
  tags: string[];
  created_at: string;
  updated_at: string;
}

interface ChatMessageDoc {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatHistoryDrawerProps {
  app: ChatApp;
  /** Whether the drawer is open. Host controls via useState. */
  open: boolean;
  onClose: () => void;
  /** Currently-active session id (highlighted in the list). */
  currentSessionId: string | null;
  /** User clicked a session row → load its messages into the panel. */
  onLoadSession: (sessionId: string, messages: ChatMessageDoc[], title: string) => void;
  /** User clicked "✨ 新对话" → host clears state. */
  onNewSession: () => void;
}

const APP_LABEL: Record<ChatApp, string> = {
  'monitor-ask': '监控问数据',
  'dispatch-ask': '调度助手',
  'studio': '剧本工作台',
  'agent-poc': '投放助手',
};

function fmtTimeAgo(iso: string): string {
  const d = new Date(iso);
  const diffSec = (Date.now() - d.getTime()) / 1000;
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}天前`;
  return d.toLocaleDateString('zh-CN');
}

export default function ChatHistoryDrawer({
  app, open, onClose, currentSessionId, onLoadSession, onNewSession,
}: ChatHistoryDrawerProps) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Per-row loading state for the "load" action — avoids the whole drawer
  // re-rendering while one specific row is in flight.
  const [loadingId, setLoadingId] = useState<string | null>(null);
  // v2026-05-28 · 搜索 + 标签筛选 (B 路径 · chat 升级主权数据库)
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [editingTagsFor, setEditingTagsFor] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  // v2026-05-28 · 批量多选 + 导出
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const refresh = useCallback(async (overrideQ?: string, overrideTag?: string) => {
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams({ app, limit: '50' });
      const q = overrideQ !== undefined ? overrideQ : query;
      const t = overrideTag !== undefined ? overrideTag : tagFilter;
      if (q.trim()) params.set('q', q.trim());
      if (t.trim()) params.set('tag', t.trim());
      const r = await fetch(`/api/chat/sessions?${params}`, { cache: 'no-store' });
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(txt || `HTTP ${r.status}`);
      }
      const data = await r.json();
      setSessions(Array.isArray(data?.sessions) ? data.sessions : []);
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [app, query, tagFilter]);

  // Debounced search: 用户敲字 300ms 后 fire
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => { void refresh(); }, 300);
    return () => clearTimeout(t);
  }, [query, tagFilter, open, refresh]);

  // 所有 session 的 tag union — 用于"按标签筛选"快选 chip
  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const sess of sessions) for (const t of sess.tags || []) s.add(t);
    return [...s].sort();
  }, [sessions]);

  async function saveTags(sessionId: string, tags: string[]) {
    try {
      const r = await fetch(`/api/chat/sessions/${sessionId}?app=${encodeURIComponent(app)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tags }),
      });
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        throw new Error(t || `HTTP ${r.status}`);
      }
      // optimistic local update
      setSessions(prev => prev.map(s => s.session_id === sessionId ? { ...s, tags } : s));
      setEditingTagsFor(null);
      setTagDraft('');
    } catch (e: any) {
      setErr(`改 tag 失败: ${e?.message || String(e)}`);
    }
  }

  function exportSession(sessionId: string, title: string, e: React.MouseEvent) {
    e.stopPropagation();
    // 直接触发浏览器下载 — 用 a tag 而不是 fetch + blob,简单可靠
    const url = `/api/chat/sessions/${sessionId}/export?app=${encodeURIComponent(app)}&format=markdown`;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 60)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // v2026-05-28 · 批量操作
  function toggleSelect(sessionId: string, e: React.MouseEvent | React.ChangeEvent) {
    if ('stopPropagation' in e) e.stopPropagation();
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId); else next.add(sessionId);
      return next;
    });
  }
  function selectAll() {
    setSelected(new Set(sessions.map(s => s.session_id)));
  }
  function clearSelection() {
    setSelected(new Set());
  }

  /** 批量导出 markdown — 一个合并文件 */
  function exportBatchMd() {
    if (selected.size === 0) return;
    const ids = [...selected].join(',');
    const url = `/api/chat/sessions/print-batch?app=${encodeURIComponent(app)}&ids=${encodeURIComponent(ids)}&format=md`;
    const a = document.createElement('a');
    a.href = url;
    a.download = `chat-batch-${selected.size}sessions.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /** 批量导出 PDF — 新 tab 打开 HTML 打印页 + 自动 print */
  function exportBatchPdf() {
    if (selected.size === 0) return;
    const ids = [...selected].join(',');
    const url = `/api/chat/sessions/print-batch?app=${encodeURIComponent(app)}&ids=${encodeURIComponent(ids)}&format=html&auto=1`;
    window.open(url, '_blank', 'noopener');
  }

  // Refresh the list each time the drawer opens — cheap (mongo find +
  // projection, no joins) and avoids stale "X分钟前" labels.
  // (Refresh on open is handled by the debounced effect above — query/tagFilter
  // change triggers fetch; open=true is also a dep there, so this duplicate
  // useEffect is removed to avoid double-fetch on every open.)

  async function handleLoad(s: SessionSummary) {
    if (loadingId) return;
    setLoadingId(s.session_id);
    try {
      const r = await fetch(
        `/api/chat/sessions/${s.session_id}?app=${encodeURIComponent(app)}`,
        { cache: 'no-store' },
      );
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        setErr(t || `HTTP ${r.status}`);
        return;
      }
      const data = await r.json();
      onLoadSession(
        s.session_id,
        Array.isArray(data?.messages) ? data.messages : [],
        s.title,
      );
      onClose();
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      setLoadingId(null);
    }
  }

  async function handleDelete(s: SessionSummary, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm(`删除会话 "${s.title}" ?\n\n这个操作不可撤销 — 会话的全部消息会从 mongodb 永久移除。`)) return;
    try {
      const r = await fetch(
        `/api/chat/sessions/${s.session_id}?app=${encodeURIComponent(app)}`,
        { method: 'DELETE' },
      );
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        setErr(t || `HTTP ${r.status}`);
        return;
      }
      setSessions(prev => prev.filter(x => x.session_id !== s.session_id));
      // If we just deleted the active session, also clear it from the panel.
      if (s.session_id === currentSessionId) onNewSession();
    } catch (e: any) {
      setErr(e?.message || String(e));
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div className="flex-1 bg-black/30" onClick={onClose} />
      {/* Drawer body — fixed width, slides from right */}
      <div className="w-[380px] bg-white shadow-2xl flex flex-col border-l border-hairline animate-in slide-in-from-right duration-150">
        <div className="px-4 py-3 border-b border-hairline bg-gradient-to-r from-accent/5 to-transparent flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-ink">📜 历史会话</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-surface-2 text-ink-tertiary">{APP_LABEL[app]}</span>
            {sessions.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-accent/10 text-accent">{sessions.length}</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => refresh()}
              disabled={loading}
              title="刷新列表"
              className="text-[11px] px-2 py-1 rounded-md hover:bg-surface-2 text-ink-tertiary"
            >
              {loading ? '⏳' : '↻'}
            </button>
            <button
              onClick={onClose}
              title="关闭"
              className="text-[11px] px-2 py-1 rounded-md hover:bg-surface-2 text-ink-tertiary"
            >
              ✕
            </button>
          </div>
        </div>

        {/* New session action */}
        <div className="px-4 py-2 border-b border-hairline">
          <button
            onClick={() => { onNewSession(); onClose(); }}
            className="w-full px-3 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent-hover transition"
          >
            ✨ 开始新对话
          </button>
        </div>

        {/* v2026-05-28 · 搜索 + 标签筛选 (B 路径 · chat 升级主权数据库) */}
        <div className="px-4 py-2 border-b border-hairline space-y-2">
          <div className="relative">
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="🔍 搜主题 / hook / 卖点 关键词..."
              className="w-full pl-2.5 pr-7 py-1.5 rounded-md border border-hairline bg-surface-1 text-[12px] focus:border-accent focus:bg-white outline-none"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                title="清空搜索"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-ink-tertiary hover:text-ink"
              >✕</button>
            )}
          </div>
          {allTags.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10px] text-ink-tertiary">标签:</span>
              <button
                onClick={() => setTagFilter('')}
                className={`text-[10px] px-1.5 py-0.5 rounded-full border transition ${tagFilter === '' ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}
              >全部</button>
              {allTags.map(t => (
                <button
                  key={t}
                  onClick={() => setTagFilter(tagFilter === t ? '' : t)}
                  className={`text-[10px] px-1.5 py-0.5 rounded-full border transition ${tagFilter === t ? 'bg-accent/10 border-accent text-accent font-medium' : 'bg-surface-2 border-hairline text-ink-muted hover:border-accent/40'}`}
                >🏷 {t}</button>
              ))}
            </div>
          )}
        </div>

        {/* v2026-05-28 · 批量操作条 — 始终显示(0 选时灰态提示用户勾选)。
            之前藏起来用户找不到 PDF 功能。现在常驻 = 功能可发现 + 操作明确 */}
        {sessions.length > 0 && (
          <div className={`px-4 py-2 border-b flex items-center justify-between gap-2 flex-wrap ${selected.size > 0 ? 'border-accent/20 bg-accent/5' : 'border-hairline bg-surface-2/40'}`}>
            <div className={`flex items-center gap-2 text-[11px] ${selected.size > 0 ? 'text-accent font-medium' : 'text-ink-tertiary'}`}>
              {selected.size > 0 ? (
                <>
                  <span>☑ 已选 {selected.size}</span>
                  <button onClick={selectAll} className="text-[10px] text-ink-tertiary hover:text-accent underline">全选({sessions.length})</button>
                  <button onClick={clearSelection} className="text-[10px] text-ink-tertiary hover:text-rose-600">清空</button>
                </>
              ) : (
                <>
                  <span>📦 批量导出</span>
                  <button onClick={selectAll} className="text-[10px] text-ink-tertiary hover:text-accent underline">全选({sessions.length})</button>
                  <span className="text-[10px] text-ink-tertiary">· 或勾选要导出的会话 ↓</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={exportBatchMd}
                disabled={selected.size === 0}
                title={selected.size > 0 ? `把选中的 ${selected.size} 个会话合并成一个 markdown 文件下载` : '先勾选会话才能批量导出 .md'}
                className="text-[10px] px-2 py-1 rounded-md bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted disabled:opacity-40 disabled:cursor-not-allowed"
              >📥 合并 .md</button>
              <button
                onClick={exportBatchPdf}
                disabled={selected.size === 0}
                title={selected.size > 0 ? `把选中的 ${selected.size} 个会话合并成一个 PDF 文件(新 tab 打开 → 自动弹打印对话框 → 选「另存为 PDF」)` : '先勾选会话才能批量导出 PDF'}
                className="text-[10px] px-2 py-1 rounded-md bg-accent text-white hover:bg-accent-hover border border-accent font-medium disabled:bg-surface-3 disabled:text-ink-tertiary disabled:border-hairline disabled:cursor-not-allowed"
              >📄 合并 PDF</button>
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto">
          {err && (
            <div className="px-4 py-2 text-[11px] text-rose-700 bg-rose-50 border-b border-rose-200 flex items-start justify-between gap-2">
              <span>⚠ {err}</span>
              <button onClick={() => setErr(null)} className="text-rose-500 hover:text-rose-700 shrink-0">✕</button>
            </div>
          )}
          {loading && sessions.length === 0 ? (
            <div className="px-4 py-8 text-[11px] text-ink-tertiary text-center">加载中…</div>
          ) : sessions.length === 0 ? (
            <div className="px-4 py-12 text-[11px] text-ink-tertiary text-center">
              <div className="text-3xl mb-2">📭</div>
              <div>还没有历史会话</div>
              <div className="mt-1">发出第一条消息后会自动保存到这里</div>
            </div>
          ) : (
            <div className="divide-y divide-hairline">
              {sessions.map((s) => {
                const isActive = s.session_id === currentSessionId;
                const isLoading = loadingId === s.session_id;
                return (
                  <div
                    key={s.session_id}
                    className={`relative w-full px-4 py-2.5 transition border-l-4 ${
                      isActive ? 'bg-accent/10 border-l-accent' : selected.has(s.session_id) ? 'bg-accent/5 border-l-accent/40' : 'border-l-transparent hover:bg-surface-2'
                    }`}
                  >
                    {/* 多选 checkbox — 左上角,独立 click 区不和载入冲突 */}
                    <label
                      onClick={(e) => e.stopPropagation()}
                      className="absolute top-3 left-1 cursor-pointer p-1"
                      title="选中以批量导出"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(s.session_id)}
                        onChange={(e) => toggleSelect(s.session_id, e)}
                        className="accent-accent w-3.5 h-3.5"
                      />
                    </label>
                    {/* 主点击区 → 载入 session */}
                    <button
                      onClick={() => handleLoad(s)}
                      disabled={isLoading}
                      className="w-full text-left disabled:opacity-60 pl-5"
                    >
                      <div className="min-w-0">
                        <div className={`text-[12px] font-medium truncate pr-16 ${isActive ? 'text-accent' : 'text-ink'}`}>
                          {isActive && '● '}{s.title || '(未命名)'}
                        </div>
                        {s.last_user_message_preview && (
                          <div className="text-[10px] text-ink-tertiary mt-0.5 line-clamp-2">
                            {s.last_user_message_preview}
                          </div>
                        )}
                        <div className="text-[10px] text-ink-tertiary mt-1 flex items-center gap-2 flex-wrap">
                          <span>💬 {Math.ceil(s.message_count / 2)} 轮</span>
                          <span>·</span>
                          <span>{fmtTimeAgo(s.updated_at)}</span>
                          {s.total_cost_usd > 0 && (
                            <>
                              <span>·</span>
                              <span>${s.total_cost_usd.toFixed(3)}</span>
                            </>
                          )}
                        </div>
                      </div>
                      {isLoading && (
                        <div className="text-[10px] text-accent mt-1">⏳ 载入中…</div>
                      )}
                    </button>

                    {/* tags 展示 / 编辑区 — pl-5 与主按钮对齐(让出 checkbox) */}
                    <div className="mt-1.5 flex items-center gap-1 flex-wrap pl-5">
                      {(s.tags || []).map(t => (
                        <span key={t} className="text-[9px] px-1.5 py-0.5 rounded-full bg-accent/10 text-accent border border-accent/20">🏷 {t}</span>
                      ))}
                      {editingTagsFor === s.session_id ? (
                        <input
                          autoFocus
                          value={tagDraft}
                          onChange={e => setTagDraft(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              const t = tagDraft.trim();
                              if (t) saveTags(s.session_id, [...(s.tags || []), t]);
                            } else if (e.key === 'Escape') {
                              setEditingTagsFor(null);
                              setTagDraft('');
                            }
                          }}
                          onBlur={() => { setEditingTagsFor(null); setTagDraft(''); }}
                          placeholder="Enter 保存 / Esc 取消"
                          className="text-[10px] px-1.5 py-0.5 rounded border border-accent bg-white focus:outline-none w-28"
                        />
                      ) : (
                        <button
                          onClick={(e) => { e.stopPropagation(); setEditingTagsFor(s.session_id); setTagDraft(''); }}
                          className="text-[9px] px-1 py-0.5 text-ink-tertiary hover:text-accent"
                          title="加标签"
                        >+ 加 tag</button>
                      )}
                      {(s.tags || []).length > 0 && (
                        <button
                          onClick={(e) => { e.stopPropagation(); saveTags(s.session_id, []); }}
                          className="text-[9px] px-1 text-ink-tertiary hover:text-rose-600"
                          title="清空标签"
                        >×</button>
                      )}
                    </div>

                    {/* 操作按钮 — 绝对定位右上,不打断主按钮 */}
                    <div className="absolute top-2 right-2 flex items-center gap-0.5 opacity-60 hover:opacity-100 transition">
                      <button
                        onClick={(e) => exportSession(s.session_id, s.title, e)}
                        title="导出对话为 markdown"
                        className="text-[10px] text-ink-tertiary hover:text-accent px-1"
                      >📥</button>
                      <button
                        onClick={(e) => handleDelete(s, e)}
                        title="删除会话"
                        className="text-[10px] text-ink-tertiary hover:text-rose-600 px-1"
                      >🗑</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
