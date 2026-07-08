export type VideoContentItem =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string }; role?: string }
  | { type: 'video_url'; video_url: { url: string }; role?: string }
  | { type: 'audio_url'; audio_url: { url: string }; role?: string };

export type ChatContent =
  | string
  | Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } }
    | { type: 'video_url'; video_url: { url: string } }
    | { type: 'audio_url'; audio_url: { url: string } }
  >;

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: ChatContent };

type VideoTaskInput = {
  model: string;
  prompt: string;
  content?: VideoContentItem[];
  asset_id?: string;
  asset_ids?: string[];
  ratio?: string;
  duration?: number;
  resolution?: string;
  generate_audio?: boolean;
  watermark?: boolean;
  seed?: number;
  safety_identifier?: string;
};

function baseUrl(): string {
  return (process.env.ICLOUDSKY_BASE_URL || 'https://vertex-api.icloudsky.com').replace(/\/+$/, '');
}

function apiKey(): string {
  const key = process.env.ICLOUDSKY_API_KEY;
  if (!key) throw new Error('ICLOUDSKY_API_KEY not configured');
  return key;
}

async function parseJson(res: Response): Promise<any> {
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(data?.error?.message || data?.message || text || `request failed: ${res.status}`);
  return data;
}

export async function createVideoTask(input: VideoTaskInput): Promise<any> {
  const ids = [...new Set([input.asset_id, ...(input.asset_ids || [])].filter(Boolean) as string[])];
  const content = [...(input.content || [{ type: 'text', text: input.prompt } as VideoContentItem])];
  for (const id of ids) {
    content.push({ type: 'image_url', image_url: { url: `asset://${id}` }, role: 'reference_image' });
  }

  const body = {
    model: input.model,
    prompt: input.prompt,
    metadata: {
      content,
      ratio: input.ratio,
      duration: input.duration,
      resolution: input.resolution,
      generate_audio: input.generate_audio,
      watermark: input.watermark,
      seed: input.seed,
      safety_identifier: input.safety_identifier,
    },
  };

  const res = await fetch(`${baseUrl()}/v1/videos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify(body),
  });
  return parseJson(res);
}

export async function getVideoTask(taskId: string): Promise<any> {
  const res = await fetch(`${baseUrl()}/v1/videos/${encodeURIComponent(taskId)}`, {
    headers: { Authorization: `Bearer ${apiKey()}` },
    cache: 'no-store',
  });
  return parseJson(res);
}

export function isSuccess(status: string): boolean {
  return /^(succeeded|success|completed|complete)$/i.test(status || '');
}

export function isTerminal(status: string): boolean {
  return isSuccess(status) || /^(failed|cancelled|canceled)$/i.test(status || '');
}

export function extractVideoUrl(task: any): string | undefined {
  return task?.url || task?.video_url || task?.output_url || task?.metadata?.url || task?.metadata?.video_url ||
    task?.data?.url || task?.result?.url || task?.outputs?.[0]?.url || task?.outputs?.[0];
}

export async function generateImages(input: {
  model: string;
  prompt: string;
  n?: number;
  size?: string;
  quality?: string;
  output_format?: string;
}): Promise<{ images: Array<{ b64_json?: string; url?: string }>; usage?: any }> {
  const res = await fetch(`${baseUrl()}/v1/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify(input),
  });
  const data = await parseJson(res);
  return { images: data.images || data.data || [], usage: data.usage };
}

export async function chatCompletion(messages: ChatMessage[], model: string, opts: { temperature?: number; max_tokens?: number } = {}): Promise<string> {
  const res = await fetch(`${baseUrl()}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify({ model, messages, temperature: opts.temperature, max_tokens: opts.max_tokens }),
  });
  const data = await parseJson(res);
  return data?.choices?.[0]?.message?.content || data?.content || '';
}

export async function fetchModelPricing(): Promise<any> {
  const res = await fetch(`${baseUrl()}/v1/models/pricing`, {
    headers: { Authorization: `Bearer ${apiKey()}` },
    cache: 'no-store',
  });
  return parseJson(res);
}

export async function createAsset(input: any): Promise<any> {
  const res = await fetch(`${baseUrl()}/v1/assets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify(input),
  });
  return parseJson(res);
}

export async function getAsset(assetId: string, model?: string): Promise<any> {
  const suffix = model ? `?model=${encodeURIComponent(model)}` : '';
  const res = await fetch(`${baseUrl()}/v1/assets/${encodeURIComponent(assetId)}${suffix}`, {
    headers: { Authorization: `Bearer ${apiKey()}` },
    cache: 'no-store',
  });
  return parseJson(res);
}

export function isAssetReady(status: string): boolean {
  return /^(ready|completed|success|succeeded|approved)$/i.test(status || '');
}

export function isAssetFailed(status: string): boolean {
  return /^(failed|rejected|error|cancelled|canceled)$/i.test(status || '');
}
