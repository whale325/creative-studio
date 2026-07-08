// Shared types for the /monitor/ask agent loop and tools.

export type ToolContext = {
  username: string;
  rowLimit: number;
  timeoutMs: number;
};

export type ToolDef = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>; // JSON Schema for Anthropic tool_use
  // Runs the tool. Must throw on hard error; soft errors (no data) should
  // return ok:true with empty rows + an explanatory note.
  run: (input: any, ctx: ToolContext) => Promise<ToolRunResult>;
};

export type ToolRunResult = {
  ok: boolean;
  // Compact JSON-stringifiable payload — fed back to LLM as tool_result content.
  // Keep small (< ~50KB) so we don't blow context. Tools enforce row caps.
  payload: unknown;
  rows_returned?: number;
  truncated?: boolean;
  note?: string; // optional human note (e.g. "truncated to 1000 rows")
  error?: string;
};

// SSE event shapes streamed to the browser.
// Naming mirrors Anthropic SDK stream events but normalized for our UI.
export type AskStreamEvent =
  | { type: 'session'; session_id: string }
  | { type: 'token'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; ok: boolean; rows_returned?: number; truncated?: boolean; preview: unknown; error?: string }
  | { type: 'done'; turn_index: number; input_tokens: number; output_tokens: number; cost_usd: number; latency_ms: number }
  | { type: 'error'; code: string; message: string };
