// POST /api/studio/chat/stream
//
// 剧本工作台对话 agent(SSE)。生成 + 实时对话编辑同一个 agent:
//   - 复用 lib/monitor/agent/loop（domain-agnostic）+ Studio system prompt + tools:[]
//   - 无状态:客户端每轮带上 history（前几轮 user/assistant 文本)+ message
//   - agent 每次回复含一个 ```json fence```(全量变体),客户端解析渲染
//
// 鉴权 admin-only;CSRF + rate-limit;audit 进 kv_monitor_chat_audit(共享 token 配额)。

import { NextRequest } from 'next/server';
import type Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';
import { safeFetch } from '@studio/core/net-guard';
import { withMongoRetry } from '@/lib/mongo';
import { runAgentLoop } from '@/lib/monitor/agent/loop';
import { buildStudioSystemPrompt } from '@/lib/studio/prompt';
import { writeAudit, calcCost } from '@/lib/monitor/agent/audit';
import { studioChatSessionsColl, type ChatMessage } from '@/lib/monitor/mongo';
import type { AskStreamEvent } from '@/lib/monitor/agent/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_USER_MSG_LEN = 4_000;
const MAX_HISTORY_TURNS = 24;   // 防 token 撑爆:只保留最近 N 条
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_TURN_LIMIT = 50;  // hard cap on persisted turns per session
const MAX_ATTACHMENT_BYTES = 200_000;     // 单个 attachment 内容上限 ~200KB
const MAX_TOTAL_ATTACHMENT_BYTES = 800_000; // 全部 attachment 加起来上限 ~800KB
const MAX_ATTACHMENTS = 8;

type ClientMsg = { role: 'user' | 'assistant'; content: string };

/**
 * Reference attachment shape sent from the studio frontend.
 *
 * Two delivery modes:
 *   - inline text: frontend already has the bytes (text paste, .txt/.md/.html
 *     file read in browser) → just pass `text` directly
 *   - URL: server fetches the URL, strips HTML, returns the result (used for
 *     "把这篇网页/blog 当参考素材")
 *
 * v2-Phase2 (后续): pdf / docx kinds will be added once we ship the
 * `pdf-parse` + `mammoth` dependency layer. For now those mime types should
 * be rejected client-side with a "先转 txt 再上传" hint.
 */
type ReferenceAttachment = {
  kind: 'text' | 'url' | 'video-transcript' | 'pdf-text' | 'docx-text';
  /** Display label shown to the agent — original filename or URL host. */
  name: string;
  /** Inline text payload (kind=text/video-transcript/pdf-text/docx-text). */
  text?: string;
  /** URL to fetch (kind=url). Server fetches + strips HTML. */
  url?: string;
};

function sanitizeAttachments(raw: unknown): ReferenceAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: ReferenceAttachment[] = [];
  for (const a of raw.slice(0, MAX_ATTACHMENTS)) {
    if (!a || typeof a !== 'object') continue;
    const kind = (a as any).kind;
    const name = String((a as any).name || '').slice(0, 200);
    if (kind === 'url') {
      const url = String((a as any).url || '');
      if (!/^https?:\/\//i.test(url)) continue;
      out.push({ kind: 'url', name: name || url, url });
    } else if (kind === 'text' || kind === 'video-transcript' || kind === 'pdf-text' || kind === 'docx-text') {
      const text = String((a as any).text || '').slice(0, MAX_ATTACHMENT_BYTES);
      if (!text.trim()) continue;
      out.push({ kind, name: name || `${kind}.txt`, text });
    }
  }
  return out;
}

/**
 * Crude HTML → text. Drop <script>/<style>/<nav>/<footer>, strip tags,
 * collapse whitespace. We don't need perfect — the agent just needs enough
 * signal to incorporate the reference. ~20 lines saves a `cheerio` dep.
 */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '')
    .replace(/<aside[\s\S]*?<\/aside>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolve URL-kind attachments into inline text via server-side fetch + HTML
 * strip. Runs in parallel for speed. Failures swallowed (the attachment gets
 * a synthetic placeholder so the agent knows the user *tried* to include it
 * but it didn't come through — useful narration material).
 */
async function resolveAttachmentURLs(atts: ReferenceAttachment[]): Promise<ReferenceAttachment[]> {
  return Promise.all(atts.map(async (a) => {
    if (a.kind !== 'url' || !a.url) return a;
    try {
      // SSRF guard(2026-06-29):用户附带的 url 经 safeFetch 收口 — 拒内网/元数据 + 每跳重校验。
      const r = await safeFetch(a.url, {
        headers: { 'user-agent': 'Mozilla/5.0 (Vibix StudioChat reference fetcher)' },
      }, {
        timeoutMs: 10_000,
        allowedContentTypes: ['text/', 'application/xhtml', 'application/json', 'application/xml'],
        maxBytes: 8 * 1024 * 1024,
      });
      if (!r.ok) {
        return { ...a, kind: 'text' as const, text: `(URL fetch failed: HTTP ${r.status} ${r.statusText})` };
      }
      const html = await r.text();
      const text = htmlToText(html).slice(0, MAX_ATTACHMENT_BYTES);
      return { ...a, kind: 'text' as const, text: text || '(empty page body after HTML strip)' };
    } catch (e) {
      return { ...a, kind: 'text' as const, text: `(URL fetch error: ${(e as Error).message})` };
    }
  }));
}

/**
 * Render attachments into a markdown preamble that goes ABOVE the user's
 * message in the prompt. Bounded by MAX_TOTAL_ATTACHMENT_BYTES to keep token
 * cost predictable — if total exceeds the cap we truncate and note it.
 */
function renderAttachmentsPreamble(atts: ReferenceAttachment[]): string {
  if (atts.length === 0) return '';
  let used = 0;
  const lines: string[] = [];
  lines.push('# 参考素材 (用户附带的 reference, 生成剧本时**必须**纳入考虑)');
  lines.push('');
  for (const a of atts) {
    const body = (a.text || '').trim();
    if (!body) continue;
    const slice = body.slice(0, Math.max(0, MAX_TOTAL_ATTACHMENT_BYTES - used));
    if (slice.length === 0) {
      lines.push(`> (其余 attachment "${a.name}" 因总体长度超限被截断)`);
      break;
    }
    lines.push(`## 附件: ${a.name}  [${a.kind}]`);
    lines.push('```');
    lines.push(slice);
    lines.push('```');
    lines.push('');
    used += slice.length;
  }
  lines.push('---');
  lines.push('');
  return lines.join('\n');
}

function sse(event: AskStreamEvent): Uint8Array {
  return new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

/** Map mongo-persisted ChatMessage[] → Anthropic.Messages.MessageParam[]. */
function historyFromPersisted(messages: ChatMessage[]): Anthropic.Messages.MessageParam[] {
  return messages.slice(-MAX_HISTORY_TURNS).map((m) => ({
    role: m.role,
    content: (m.content || '').slice(0, 8_000),
  }));
}

function sanitizeHistory(raw: unknown): Anthropic.Messages.MessageParam[] {
  if (!Array.isArray(raw)) return [];
  const out: Anthropic.Messages.MessageParam[] = [];
  for (const m of raw.slice(-MAX_HISTORY_TURNS)) {
    const role = (m as ClientMsg)?.role;
    const content = (m as ClientMsg)?.content;
    if ((role === 'user' || role === 'assistant') && typeof content === 'string' && content.length > 0) {
      out.push({ role, content: content.slice(0, 8_000) });
    }
  }
  return out;
}

function ymdUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'content-type': 'application/json' } });
  // v2026-05-28 · 剧本工作台对所有登录用户开放(原 admin-only 限制取消)。
  // 每人写到自己 username 名下,互不污染;admin 可通过 /api/studio/grant-access
  // 把自己的剧本+对话授权给指定用户。

  const csrfBlock = csrfGuard(req);
  if (csrfBlock) return csrfBlock;

  const rl = check(`studio:${session.username}`, 40, 5 * 60_000);
  if (!rl.allowed) {
    return new Response(JSON.stringify({ error: 'rate_limited', retry_after_ms: rl.retryAfterMs }), {
      status: 429, headers: { 'content-type': 'application/json' },
    });
  }

  let body: any;
  try { body = await req.json(); } catch {
    return new Response(JSON.stringify({ error: 'invalid json' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }
  const userMessage: string = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!userMessage) return new Response(JSON.stringify({ error: 'empty message' }), { status: 400, headers: { 'content-type': 'application/json' } });
  if (userMessage.length > MAX_USER_MSG_LEN) {
    return new Response(JSON.stringify({ error: `message too long (>${MAX_USER_MSG_LEN})` }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  // ---- Session resolution (mongo-backed) -----------------------------------
  // Client passes `session_id` if continuing an existing thread; otherwise we
  // mint a new UUID and start fresh. Same pattern as /monitor/ask. The mongo
  // history is the source of truth — `body.history` (legacy field) is now
  // only honored when no session_id is given (anonymous one-shot).
  let sessionId: string;
  if (typeof body?.session_id === 'string' && UUID_RE.test(body.session_id)) {
    sessionId = body.session_id;
  } else {
    sessionId = randomUUID();
  }

  // CRITICAL: mongo load must be fail-OPEN. If the SSH tunnel hiccuped
  // (transient ECONNREFUSED 127.0.0.1:27017) and we let this throw, the
  // entire SSE stream returns 500 → frontend shows "(无输出)" → user
  // thinks the agent is broken. Better to drop history this one turn than
  // to silently break the chat.
  let sessColl: Awaited<ReturnType<typeof studioChatSessionsColl>> | null = null;
  // `existing` typed as `any` because the awaited findOne return inferred
  // through `null` initializer can collapse to `never` in this version of TS.
  // Runtime shape is ChatSessionDoc | null — we use it carefully below.
  let existing: any = null;
  let mongoAvailable = true;
  try {
    sessColl = await studioChatSessionsColl();
    existing = await withMongoRetry(async () =>
      sessColl!.findOne({ session_id: sessionId, username: session.username } as any),
    );
  } catch (e) {
    mongoAvailable = false;
    // eslint-disable-next-line no-console
    console.error(`[studio chat] mongo load failed (fail-open, history dropped this turn): ${(e as Error).message}`);
  }
  if (existing && existing.messages.length >= SESSION_TURN_LIMIT * 2) {
    return new Response(JSON.stringify({
      error: 'session_full',
      message: 'Session reached message cap. Start a new one.',
    }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  const priorMessages: ChatMessage[] = existing?.messages ?? [];
  // Prefer mongo-persisted history over the client-echoed history (legacy
  // path). If mongo dropped, fall back to client history so at least
  // single-turn continuity within this browser tab still works.
  const history = priorMessages.length > 0
    ? historyFromPersisted(priorMessages)
    : sanitizeHistory(body?.history);

  // Reference attachments (text paste / URL / .txt|.md|.html file upload).
  // URL-kind attachments are server-fetched here and resolved to plain text;
  // results are rendered as a markdown preamble PREPENDED to the user's
  // message so the agent sees them as the first thing in this turn's prompt.
  // Failure modes (404, timeout, fetch error) become inline placeholder
  // text — never crashes the turn.
  const rawAttachments = sanitizeAttachments(body?.attachments);
  const resolvedAttachments = rawAttachments.length > 0
    ? await resolveAttachmentURLs(rawAttachments)
    : [];
  const attachmentsPreamble = renderAttachmentsPreamble(resolvedAttachments);
  const augmentedUserMessage = attachmentsPreamble
    ? `${attachmentsPreamble}# 用户本轮请求\n\n${userMessage}`
    : userMessage;

  const turnStart = Date.now();
  const model = process.env.ASK_MODEL || 'claude-sonnet-4-6';

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AskStreamEvent) => { try { controller.enqueue(sse(e)); } catch { /* closed */ } };
      let final: any = null;
      let err: any = null;

      // Echo the session_id so the frontend can persist it (localStorage) and
      // resume on next page load. Sent BEFORE streaming starts so even if the
      // model call fails the client has a usable id.
      send({ type: 'session', session_id: sessionId });

      try {
        const gen = runAgentLoop({
          username: session.username,
          history,
          userMessage: augmentedUserMessage,
          tools: [],   // 纯对话 agent,不需要工具
          systemPrompt: buildStudioSystemPrompt(),
        });
        while (true) {
          const next = await gen.next();
          if (next.done) { final = next.value; break; }
          send(next.value);
        }
      } catch (e: any) {
        err = e;
        send({ type: 'error', code: 'AGENT_FAILED', message: e?.message || String(e) });
      }

      const latencyMs = Date.now() - turnStart;
      const inputTok = final?.inputTokens ?? 0;
      const outputTok = final?.outputTokens ?? 0;
      const cost = calcCost(model, inputTok, outputTok);

      if (final) {
        send({ type: 'done', turn_index: priorMessages.length / 2, input_tokens: inputTok, output_tokens: outputTok, cost_usd: cost, latency_ms: latencyMs });
      }

      // ---- Persist session to mongo (don't block stream close) ----
      // Already fail-open at load — here we additionally short-circuit if
      // mongo was unavailable above (no point trying again 5s later) AND
      // wrap in try/catch so any new failure mode doesn't crash the stream.
      try {
        if (final && mongoAvailable && sessColl) {
          const now = new Date();
          const newMessages: ChatMessage[] = [
            ...priorMessages,
            { role: 'user', content: userMessage, created_at: now },
            { role: 'assistant', content: final.assistantText || '', tool_calls: final.toolCalls || [], created_at: new Date() },
          ];
          const title = existing?.title
            ?? (userMessage.length > 40 ? userMessage.slice(0, 40) + '…' : userMessage);
          // v2026-05-28 · 安全修复:filter 必须带 username,否则 aaa
          // (被授权用户) 续聊 admin 的 session 时,这个 upsert 会**覆写**
          // admin 的 doc。加 username 约束后,aaa 续聊 = upsert 出一条
          // username=aaa 的独立副本(同 session_id 但 owner 不同),admin
          // 那条不动。fork 语义自然出现 — 被授权用户的继续创作不污染原作者。
          await withMongoRetry(async () => {
            await sessColl!.updateOne(
              { session_id: sessionId, username: session.username } as any,
              {
                $set: {
                  messages: newMessages,
                  total_tokens: (existing?.total_tokens ?? 0) + inputTok + outputTok,
                  total_cost_usd: (existing?.total_cost_usd ?? 0) + cost,
                  updated_at: now,
                  title,
                },
                $setOnInsert: { session_id: sessionId, username: session.username, created_at: now },
              },
              { upsert: true },
            );
          });
        }
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error('[studio chat] session persist failed:', (e as Error)?.message);
      }

      // audit(配额 + 成本追踪),失败不影响响应
      try {
        await writeAudit({
          session_id: `studio-${session.username}-${ymdUtc(new Date())}`,
          username: session.username,
          turn_index: history.length,
          user_message: userMessage,
          assistant_message: final?.assistantText || '',
          tool_calls: final?.toolCalls || [],
          input_tokens: inputTok,
          output_tokens: outputTok,
          cost_usd: cost,
          model,
          latency_ms: latencyMs,
          ok: !err,
          error: err ? (err.message || String(err)) : undefined,
        });
      } catch (e) {
        console.error('[studio chat] audit failed:', (e as Error)?.message);
      }

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
