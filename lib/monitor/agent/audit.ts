// Per-turn audit writer. Records what was asked, what tools ran, what was
// answered, and how much it cost. Used for:
//   1. Cost tracking (quota.ts reads from here)
//   2. Debugging bad answers (find the turn, see the tool calls)
//   3. Future: distilling examples to improve system prompt

import { chatAuditColl, type ToolCallRecord } from '@/lib/monitor/mongo';

export type AuditTurn = {
  session_id: string;
  username: string;
  turn_index: number;
  user_message: string;
  assistant_message: string;
  tool_calls: ToolCallRecord[];
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  model: string;
  latency_ms: number;
  ok: boolean;
  error?: string;
};

export async function writeAudit(turn: AuditTurn): Promise<void> {
  try {
    const coll = await chatAuditColl();
    await coll.insertOne({
      ...turn,
      created_at: new Date(),
    } as any);
  } catch (e) {
    // Audit must NEVER block the user response. Log to stderr and swallow.
    // eslint-disable-next-line no-console
    console.error('[ask audit] write failed:', e);
  }
}

// Sonnet 4.6 pricing as of 2026-05 (USD per 1M tokens). Update if pricing changes.
// Source: Anthropic public pricing — input $3, output $15.
const PRICE_PER_M = {
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-sonnet-4-5': { input: 3, output: 15 },
  'claude-opus-4-7':   { input: 15, output: 75 },
  'claude-haiku-4-5':  { input: 1, output: 5 },
} as const;

export function calcCost(model: string, inputTokens: number, outputTokens: number): number {
  // Match by prefix (e.g. "claude-haiku-4-5-20251001" → "claude-haiku-4-5")
  let rate = PRICE_PER_M['claude-sonnet-4-6']; // default
  for (const [key, r] of Object.entries(PRICE_PER_M)) {
    if (model.startsWith(key)) { rate = r as any; break; }
  }
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
}
