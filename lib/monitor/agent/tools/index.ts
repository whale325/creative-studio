// Tool registry. Phase 1 = 2 tools. Phase 2 will add compare/aggregate/anomalies.

import type { ToolDef } from '../types';
import { queryPaidDaily } from './query-paid-daily';
import { getGovernanceStatus } from './get-governance-status';

export const ALL_TOOLS: ToolDef[] = [
  queryPaidDaily,
  getGovernanceStatus,
];

export function getTool(name: string): ToolDef | null {
  return ALL_TOOLS.find(t => t.name === name) ?? null;
}

// Anthropic API expects { name, description, input_schema } only.
export function toolsForAnthropic() {
  return ALL_TOOLS.map(({ name, description, input_schema }) => ({
    name,
    description,
    input_schema: input_schema as any,
  }));
}
