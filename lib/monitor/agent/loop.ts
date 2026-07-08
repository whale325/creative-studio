// Agent loop: drives a streaming Anthropic Messages call with tool_use.
//
// Yields normalized SSE events (AskStreamEvent) for the route handler to
// pipe to the browser. Loop terminates when:
//   - stop_reason !== 'tool_use' (final assistant turn complete), OR
//   - tool call budget (ASK_MAX_TOOL_CALLS) exhausted, OR
//   - an unrecoverable error happens (yielded as 'error' event then throws)
//
// Why generator-based: SSE is naturally a producer/consumer pattern.
// AsyncGenerator lets the route handler `for-await` events without us
// needing to pass callbacks down through the tool layer.

import Anthropic from '@anthropic-ai/sdk';
import type { AskStreamEvent, ToolContext, ToolDef, ToolRunResult } from './types';
import type { ToolCallRecord } from '@/lib/monitor/mongo';

type LoopParams = {
  username: string;
  // Prior turns of THIS session, already in Anthropic message format.
  history: Anthropic.Messages.MessageParam[];
  // The new user message being added this turn.
  userMessage: string;
  // Domain-specific tools (monitor / dispatch / ...).
  tools: ToolDef[];
  // Domain-specific system prompt (already built with {username, today, ...}).
  systemPrompt: string;
};

export type LoopFinal = {
  assistantText: string;
  toolCalls: ToolCallRecord[];
  inputTokens: number;
  outputTokens: number;
  // Updated message history to persist back to session (incl. this turn's
  // user msg, intermediate tool_use/tool_result rounds, and final assistant).
  updatedHistory: Anthropic.Messages.MessageParam[];
};

// Cap on tool result size sent back to LLM (saves tokens; tool prints note).
const TOOL_RESULT_MAX_CHARS = 20_000;
const PREVIEW_MAX_CHARS = 2_000;

function stringifyForLLM(r: ToolRunResult): string {
  const out = JSON.stringify(r);
  if (out.length <= TOOL_RESULT_MAX_CHARS) return out;
  return out.slice(0, TOOL_RESULT_MAX_CHARS) + `\n[truncated at ${TOOL_RESULT_MAX_CHARS} chars]`;
}

function previewForUI(payload: unknown): unknown {
  const s = typeof payload === 'string' ? payload : JSON.stringify(payload);
  if (s.length <= PREVIEW_MAX_CHARS) return payload;
  return s.slice(0, PREVIEW_MAX_CHARS) + ' …';
}

export async function* runAgentLoop(params: LoopParams): AsyncGenerator<AskStreamEvent, LoopFinal, void> {
  // Key 优先级：ANTHROPIC_API_KEY(直连 Anthropic) → 否则走 icloudsky 网关
  // (它支持 Anthropic /v1/messages 格式,用同一个 ICLOUDSKY_API_KEY,免单独 Anthropic key)。
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const icloudKey = process.env.ICLOUDSKY_API_KEY;
  const apiKey = anthropicKey || icloudKey;
  const baseURL = anthropicKey ? undefined : (process.env.ICLOUDSKY_BASE_URL || 'https://vertex-api.icloudsky.com');
  if (!apiKey) {
    yield { type: 'error', code: 'NO_API_KEY', message: '未配置 ANTHROPIC_API_KEY 或 ICLOUDSKY_API_KEY' };
    throw new Error('NO_API_KEY');
  }

  const model = process.env.ASK_MODEL || 'claude-sonnet-4-6';
  // Default bumped 10 → 15: first-turn auto-open (`query_paid_daily` +
  // `get_governance_status` in parallel) already eats 2-3 tool calls before
  // the agent can drill into the user's actual question. 15 leaves enough
  // headroom for the typical follow-up GAQL / range comparison without
  // hard-capping at the inconvenient moment. Override via env if needed.
  const maxToolCalls = Number(process.env.ASK_MAX_TOOL_CALLS || 15);
  const rowLimit = Number(process.env.ASK_MONGO_ROW_LIMIT || 1000);
  const timeoutMs = Number(process.env.ASK_MONGO_TIMEOUT_MS || 5000);

  const client = new Anthropic(baseURL ? { apiKey, baseURL } : { apiKey });
  const system = params.systemPrompt;
  const toolMap = new Map(params.tools.map(t => [t.name, t]));
  const anthropicTools = params.tools.map(({ name, description, input_schema }) => ({
    name, description, input_schema: input_schema as any,
  }));

  const messages: Anthropic.Messages.MessageParam[] = [
    ...params.history,
    { role: 'user', content: params.userMessage },
  ];

  const toolCalls: ToolCallRecord[] = [];
  let assistantText = '';
  let totalInput = 0;
  let totalOutput = 0;
  let toolCallsUsed = 0;
  const toolCtx: ToolContext = { username: params.username, rowLimit, timeoutMs };

  // Loop iterations bounded: max (maxToolCalls + 1) — +1 for the final
  // assistant turn that summarizes after the last tool batch.
  for (let iter = 0; iter < maxToolCalls + 2; iter++) {
    const stream = client.messages.stream({
      model,
      max_tokens: 4096,
      system,
      tools: anthropicTools as any,
      messages,
    });

    // Stream text deltas to UI as they arrive.
    for await (const event of stream as any) {
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        const text = event.delta.text;
        assistantText += text;
        yield { type: 'token', text };
      }
    }

    const finalMessage: Anthropic.Messages.Message = await stream.finalMessage();
    totalInput += finalMessage.usage?.input_tokens ?? 0;
    totalOutput += finalMessage.usage?.output_tokens ?? 0;

    // Append assistant turn verbatim (required by Anthropic for tool_use continuation).
    messages.push({ role: 'assistant', content: finalMessage.content as any });

    if (finalMessage.stop_reason !== 'tool_use') break;

    const toolUseBlocks = finalMessage.content.filter(
      (b): b is Anthropic.Messages.ToolUseBlock => b.type === 'tool_use'
    );
    if (toolUseBlocks.length === 0) break;

    // 1) Yield tool_use events to UI FIRST (so user sees "running tool..." cards).
    for (const tu of toolUseBlocks) {
      yield { type: 'tool_use', id: tu.id, name: tu.name, input: tu.input };
    }

    // 2) Execute tools in parallel.
    const execStart = Date.now();
    const results = await Promise.all(toolUseBlocks.map(async (tu) => {
      if (toolCallsUsed >= maxToolCalls) {
        const result: ToolRunResult = { ok: false, payload: null, error: 'Tool call budget exhausted for this turn' };
        const rec: ToolCallRecord = {
          id: tu.id, name: tu.name, input: tu.input as Record<string, unknown>,
          output_summary: result.error!, ok: false, error: result.error, duration_ms: 0,
        };
        return { tu, result, rec };
      }
      toolCallsUsed++;
      const tool = toolMap.get(tu.name) ?? null;
      const t0 = Date.now();
      let result: ToolRunResult;
      if (!tool) {
        result = { ok: false, payload: null, error: `Unknown tool: ${tu.name}` };
      } else {
        try {
          result = await tool.run(tu.input, toolCtx);
        } catch (e: any) {
          result = { ok: false, payload: null, error: e?.message || String(e) };
        }
      }
      const duration = Date.now() - t0;
      const rec: ToolCallRecord = {
        id: tu.id,
        name: tu.name,
        input: tu.input as Record<string, unknown>,
        output_summary: typeof result.payload === 'string'
          ? result.payload.slice(0, 2000)
          : JSON.stringify(result.payload ?? null).slice(0, 2000),
        rows_returned: result.rows_returned,
        truncated: result.truncated,
        ok: result.ok,
        error: result.error,
        duration_ms: duration,
      };
      return { tu, result, rec };
    }));
    void execStart;

    // 3) Yield tool_result events + accumulate tool_calls record.
    for (const { tu, result, rec } of results) {
      toolCalls.push(rec);
      yield {
        type: 'tool_result',
        id: tu.id,
        ok: result.ok,
        rows_returned: result.rows_returned,
        truncated: result.truncated,
        preview: previewForUI(result.payload),
        error: result.error,
      };
    }

    // 4) Append tool_results as the next user message (Anthropic protocol).
    const toolResultBlocks: Anthropic.Messages.ToolResultBlockParam[] = results.map(({ tu, result }) => ({
      type: 'tool_result' as const,
      tool_use_id: tu.id,
      content: stringifyForLLM(result),
      is_error: !result.ok,
    }));
    messages.push({ role: 'user', content: toolResultBlocks });
  }

  return {
    assistantText,
    toolCalls,
    inputTokens: totalInput,
    outputTokens: totalOutput,
    updatedHistory: messages,
  };
}
