export type PricingMap = {
  models?: Record<string, any>;
  usdPerQuota?: number;
  groupRatio?: number;
  usdToCny?: number;
};

export function fmtCNY(value: number): string {
  if (!Number.isFinite(value)) return '¥0.00';
  return `¥${value.toFixed(value >= 10 ? 1 : 2)}`;
}

export function taskCostCNY(task: {
  kind: 'image' | 'video' | string;
  model?: string;
  params?: any;
  outputs?: unknown[];
  usage?: { total_tokens?: number };
}, pricing?: PricingMap | null): { value: number; real: boolean } {
  const usdToCny = pricing?.usdToCny || Number(process.env.STUDIO_USD_CNY || 7.2);
  const model = task.model || '';
  const modelPricing = pricing?.models?.[model];
  const totalTokens = task.usage?.total_tokens;
  if (totalTokens && modelPricing?.input) {
    return { value: (totalTokens / 1_000_000) * Number(modelPricing.input) * usdToCny, real: true };
  }

  if (task.kind === 'image') {
    const n = Math.max(1, Number(task.params?.n || task.outputs?.length || 1));
    return { value: n * 0.08, real: false };
  }
  const duration = Math.max(4, Number(task.params?.duration || 5));
  const hd = String(task.params?.resolution || '').includes('1080');
  return { value: duration * (hd ? 0.28 : 0.16), real: false };
}
