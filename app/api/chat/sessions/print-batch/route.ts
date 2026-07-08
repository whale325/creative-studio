// GET /api/chat/sessions/print-batch?ids=a,b,c&app=<app>&format=html|md
//
// 批量导出多个 chat session 成一个文件 / 打印页。
//
// format:
//   - html (默认): 返回 self-contained HTML,内嵌 print CSS + auto window.print()
//                  → 用户在浏览器新 tab 打开 → 自动弹打印 → 保存为 PDF (一个文件)
//                  零服务端 PDF 依赖,无中文字体烦恼,跨平台
//   - md: 返回纯 markdown 合并文件 (附件下载)
//
// 设计原则(B 路径):chat 历史是主权数据,导出能力要让用户随时把多个对话
// 打包成可分享文档,不被锁在 mongo 里。

import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth';
import {
  chatSessionsCollByApp,
  CHAT_APPS,
  type ChatApp,
} from '@/lib/monitor/mongo';
import { withMongoRetry } from '@/lib/mongo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BATCH = 20;  // cap batch size to keep render reasonable

const APP_LABEL: Record<ChatApp, string> = {
  'monitor-ask': '监控问数据',
  'dispatch-ask': '调度助手',
  'studio': '剧本工作台',
  'agent-poc': '投放助手',
};

function err(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Minimal HTML escape so user-typed content (which may contain < > &)
// renders safely inside our HTML print page.
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return err(401, 'unauthorized');
  const url = new URL(req.url);
  const appRaw = (url.searchParams.get('app') || '').trim();
  if (!CHAT_APPS.includes(appRaw as ChatApp)) {
    return err(400, `invalid app. Expected one of: ${CHAT_APPS.join(', ')}`);
  }
  const app = appRaw as ChatApp;
  if (app !== 'studio' && session.role !== 'admin') return err(403, 'forbidden: admin only for this chat app');
  const format = (url.searchParams.get('format') || 'html').toLowerCase();
  const idsRaw = (url.searchParams.get('ids') || '').trim();
  if (!idsRaw) return err(400, 'missing ids (comma-separated session_id list)');

  const ids = idsRaw.split(',').map(s => s.trim()).filter(Boolean);
  if (ids.length === 0) return err(400, 'no valid ids');
  if (ids.length > MAX_BATCH) return err(400, `too many ids (max ${MAX_BATCH})`);
  for (const id of ids) {
    if (!UUID_RE.test(id)) return err(400, `invalid session id: ${id}`);
  }

  // v2026-05-28 · studio 启用 shared_with read 放宽,其他 owner-only
  const coll = await chatSessionsCollByApp(app);
  const filter: any = app === 'studio'
    ? { session_id: { $in: ids }, $or: [{ username: session.username }, { shared_with: session.username }] }
    : { session_id: { $in: ids }, username: session.username };
  const docs = await withMongoRetry(async () =>
    (coll as any).find(filter).toArray(),
  );
  if (docs.length === 0) return err(404, 'no sessions found (or not yours)');

  // Sort by the order user passed (so 视觉一致)
  const idxMap = new Map(ids.map((id, i) => [id, i]));
  docs.sort((a: any, b: any) => (idxMap.get(a.session_id) ?? 999) - (idxMap.get(b.session_id) ?? 999));

  if (format === 'md') {
    return renderMarkdown(app, docs);
  }
  return renderHtmlPrint(app, docs);
}

function renderMarkdown(app: ChatApp, docs: any[]): Response {
  const lines: string[] = [];
  lines.push(`# ${APP_LABEL[app]} · 批量导出 ${docs.length} 个会话`);
  lines.push(`> 导出时间: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('---');
  lines.push('');
  for (const doc of docs) {
    const messages = Array.isArray(doc.messages) ? doc.messages : [];
    const tags = Array.isArray(doc.tags) ? doc.tags as string[] : [];
    lines.push(`## ${doc.title || '(未命名)'}`);
    lines.push('');
    lines.push(`> session_id: \`${doc.session_id}\`  ·  共 ${messages.length} 条 · ${Math.floor(messages.length / 2)} 轮`);
    if (tags.length) lines.push(`> 标签: ${tags.map(t => `\`${t}\``).join(' · ')}`);
    lines.push('');
    let turn = 0;
    for (const m of messages) {
      if (m.role === 'user') turn++;
      const label = m.role === 'user' ? `👤 USER · 轮 ${turn}` : `🤖 ASSISTANT · 轮 ${turn}`;
      lines.push(`### ${label}`);
      lines.push('');
      lines.push(String(m.content || ''));
      lines.push('');
    }
    lines.push('---');
    lines.push('');
  }
  const body = lines.join('\n');
  const filename = `chat-export-${app}-${docs.length}sessions-${new Date().toISOString().slice(0,10)}.md`;
  return new Response(body, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
}

function renderHtmlPrint(app: ChatApp, docs: any[]): Response {
  // 用户体验:打开 → onload 触发 print() → 用户选 "另存为 PDF" → 一个 PDF 文件
  // 打印 CSS:A4 / 章节分页 / 中文字体优先 / 简洁排版
  const sections: string[] = [];
  for (const doc of docs) {
    const messages = Array.isArray(doc.messages) ? doc.messages : [];
    const tags = Array.isArray(doc.tags) ? doc.tags as string[] : [];
    let turn = 0;
    const msgsHtml: string[] = [];
    for (const m of messages) {
      if (m.role === 'user') turn++;
      const isUser = m.role === 'user';
      const label = isUser ? `👤 USER · 轮 ${turn}` : `🤖 ASSISTANT · 轮 ${turn}`;
      const content = esc(String(m.content || ''));
      // pre-wrap so json fence + 中文 + 换行都好看
      msgsHtml.push(`
        <div class="msg ${isUser ? 'msg-user' : 'msg-assist'}">
          <div class="msg-label">${esc(label)}</div>
          <div class="msg-body">${content}</div>
        </div>
      `);
    }
    sections.push(`
      <section class="session">
        <h2 class="session-title">${esc(doc.title || '(未命名)')}</h2>
        <div class="session-meta">
          <span>session_id: <code>${esc(doc.session_id || '')}</code></span>
          <span>共 ${messages.length} 条 · ${Math.floor(messages.length / 2)} 轮</span>
          ${tags.length ? `<span>标签: ${tags.map(t => `<code>${esc(t)}</code>`).join(' · ')}</span>` : ''}
        </div>
        ${msgsHtml.join('')}
      </section>
    `);
  }

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>${esc(APP_LABEL[app])} · 批量导出 ${docs.length} 个会话</title>
<style>
  /* 屏幕显示样式 + 打印样式 */
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Source Han Sans", sans-serif;
    color: #111;
    background: #f8f8f8;
    margin: 0;
    padding: 24px;
    line-height: 1.6;
  }
  .toolbar {
    position: sticky;
    top: 0;
    background: #fff;
    border-bottom: 1px solid #e5e5e5;
    padding: 10px 16px;
    margin: -24px -24px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    z-index: 100;
  }
  .toolbar h1 { font-size: 14px; margin: 0; }
  .toolbar .actions { display: flex; gap: 8px; }
  .btn {
    padding: 6px 14px;
    border: 1px solid #6366f1;
    background: #6366f1;
    color: white;
    border-radius: 6px;
    font-size: 13px;
    cursor: pointer;
  }
  .btn-secondary {
    background: white;
    color: #6366f1;
  }
  .container {
    max-width: 800px;
    margin: 0 auto;
    background: white;
    padding: 32px 40px;
    border-radius: 8px;
    box-shadow: 0 1px 4px rgba(0,0,0,0.06);
  }
  .session { margin-bottom: 32px; page-break-after: always; }
  .session:last-child { page-break-after: auto; }
  .session-title { font-size: 20px; margin: 0 0 8px; color: #111; }
  .session-meta {
    font-size: 11px;
    color: #777;
    margin-bottom: 16px;
    padding-bottom: 12px;
    border-bottom: 1px dashed #ddd;
    display: flex;
    gap: 16px;
    flex-wrap: wrap;
  }
  .session-meta code {
    background: #f4f4f4;
    padding: 1px 6px;
    border-radius: 3px;
    font-size: 10px;
  }
  .msg { margin: 16px 0; }
  .msg-label {
    font-size: 11px;
    color: #6366f1;
    font-weight: 600;
    margin-bottom: 4px;
  }
  .msg-assist .msg-label { color: #0ea5e9; }
  .msg-body {
    white-space: pre-wrap;
    word-break: break-word;
    background: #fafafa;
    border-left: 3px solid #e5e5e5;
    padding: 8px 12px;
    border-radius: 0 4px 4px 0;
    font-size: 13px;
  }
  .msg-user .msg-body { border-left-color: #6366f1; background: #f5f6ff; }
  .msg-assist .msg-body { border-left-color: #0ea5e9; background: #f0f9ff; }

  /* 打印优化 */
  @media print {
    body { background: white; padding: 0; }
    .toolbar { display: none; }
    .container { box-shadow: none; max-width: none; padding: 0; }
    .session { page-break-after: always; }
    @page { size: A4; margin: 1.5cm; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <h1>📄 ${esc(APP_LABEL[app])} · ${docs.length} 个会话</h1>
    <div class="actions">
      <button class="btn" onclick="window.print()">🖨 打印 / 另存为 PDF</button>
      <button class="btn btn-secondary" onclick="window.close()">关闭</button>
    </div>
  </div>
  <div class="container">
    ${sections.join('')}
  </div>
  <script>
    // v2026-05-28: 自动打印模式 — URL 带 ?auto=1 时,onload 自动弹打印对话框
    // 默认不自动,让用户先看一眼再打印 (避免误打印)
    var params = new URLSearchParams(window.location.search);
    if (params.get('auto') === '1') {
      window.addEventListener('load', function() {
        setTimeout(function() { window.print(); }, 400);
      });
    }
  </script>
</body>
</html>`;

  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}
