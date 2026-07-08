// Shared mongo helpers for /api/monitor/*. Re-uses the same MongoClient pool
// as lib/mongo.ts (which already has SSH-tunnel-resilient ping/reconnect).
//
// All collections here are read-only from the web. Writes happen via:
//   - scripts/sync-monitor-metrics.mjs (cron on Kevin's box)
//   - scripts/backfill-google-campaign-id.mjs (one-shot)
//   - POST /api/monitor/backfill (admin UI)

import type { Collection } from 'mongodb';
import { getMongo } from '@/lib/mongo';

const DB = () => process.env.MONGODB_DB || 'trending_ads';

function safe(name: string): string {
  if (!name.startsWith('kv_')) throw new Error(`SAFETY: collection must start with kv_, got ${name}`);
  return name;
}

export async function paidDailyColl(): Promise<Collection<PaidDailyDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<PaidDailyDoc>(safe('kv_monitor_paiddaily'));
}

export async function googleCampaignsColl(): Promise<Collection<GoogleCampaignDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<GoogleCampaignDoc>(safe('kv_monitor_google_campaigns'));
}

export async function syncStatusColl(): Promise<Collection<SyncStatusDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<SyncStatusDoc>(safe('kv_monitor_sync_status'));
}

// ----- v0.3 ads-monitor extensions (per PRD-monitor v0.3) -----
// Filled by scripts/sync-monitor-metrics.mjs each hour on Mac mini.
// Multi-app aware: each doc tagged with `app` (oxygeon|aigeon|newsbreak|...).

export async function metaCampaignsDailyColl(): Promise<Collection<MetaCampaignDailyDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<MetaCampaignDailyDoc>(safe('kv_monitor_meta_campaigns_daily'));
}

export async function metaAdsetsDailyColl(): Promise<Collection<MetaAdsetDailyDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<MetaAdsetDailyDoc>(safe('kv_monitor_meta_adsets_daily'));
}

export async function googleAdgroupsDailyColl(): Promise<Collection<GoogleAdgroupDailyDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<GoogleAdgroupDailyDoc>(safe('kv_monitor_google_adgroups_daily'));
}

export async function amplitudeDailyColl(): Promise<Collection<AmplitudeDailyDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<AmplitudeDailyDoc>(safe('kv_monitor_amplitude_daily'));
}

// ----- /monitor/ask AI Q&A collections (Phase 1) -----

export async function chatSessionsColl(): Promise<Collection<ChatSessionDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<ChatSessionDoc>(safe('kv_monitor_chat_sessions'));
}

export async function chatAuditColl(): Promise<Collection<ChatAuditDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<ChatAuditDoc>(safe('kv_monitor_chat_audit'));
}

// /dispatch/ask sessions (separate collection from monitor so histories don't
// mix — same session_id namespace as monitor's via uuid, can't collide). Audit
// rows continue to write to kv_monitor_chat_audit since quota is cross-domain.
export async function dispatchChatSessionsColl(): Promise<Collection<ChatSessionDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<ChatSessionDoc>(safe('kv_dispatch_chat_sessions'));
}

// /studio chat sessions — same shape as monitor/dispatch so the unified
// history drawer + list API can treat them identically. Separate collection
// keeps namespaces clean and lets future studio-specific fields (e.g.
// last_generated_variants snapshot) extend without polluting other apps.
export async function studioChatSessionsColl(): Promise<Collection<ChatSessionDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<ChatSessionDoc>(safe('kv_studio_chat_sessions'));
}

// /agent-poc chat sessions — mirrors the message stream from the Claude
// Agent SDK runner. We only persist user + assistant_text turns (the rich
// tool_use / tool_result content is heavy and the SDK already keeps its
// own JSONL transcript under per-user cwd for true mid-session resume).
// This collection's purpose is purely "list past sessions in the UI so the
// user can pick one and continue".
export async function agentPocChatSessionsColl(): Promise<Collection<ChatSessionDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<ChatSessionDoc>(safe('kv_agent_poc_chat_sessions'));
}

/**
 * Dispatch table: which collection backs which app's chat sessions. Used by
 * the unified `/api/chat/sessions` list/load API so we don't ship one route
 * per app. Adding a new app = one row here + frontend drawer integration.
 *
 * App keys are kept short + URL-safe (lowercase, hyphenated) so they can
 * appear in querystrings (`?app=studio`) without encoding.
 */
export type ChatApp = 'monitor-ask' | 'dispatch-ask' | 'studio' | 'agent-poc';
export const CHAT_APPS: readonly ChatApp[] = [
  'monitor-ask', 'dispatch-ask', 'studio', 'agent-poc',
] as const;

export async function chatSessionsCollByApp(app: ChatApp): Promise<Collection<ChatSessionDoc>> {
  switch (app) {
    case 'monitor-ask':  return chatSessionsColl();
    case 'dispatch-ask': return dispatchChatSessionsColl();
    case 'studio':       return studioChatSessionsColl();
    case 'agent-poc':    return agentPocChatSessionsColl();
  }
}

// YouTube upload cache — populated by ad-upload-google `youtube` subcommand.
// Read-only from this app; written by the skill running on whichever runner
// invoked it (Mac mini agent-poc or local CLI). Keyed by source_url_hash so
// re-running with the same .mp4 source URL is idempotent (skill checks here
// before re-uploading to YouTube).
export async function youtubeUploadsColl(): Promise<Collection<YoutubeUploadDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<YoutubeUploadDoc>(safe('kv_youtube_uploads'));
}

// kv_ad_creatives — unified registry for ALL generated ad creatives produced
// by the agent-poc workflow (images via fal.ai, copy via Claude, video via
// ad-upload, YouTube uploads via ad-upload-google). Mirrors the same shape
// regardless of source so the UI can render them with one component.
//
// Lifecycle: pending (just generated) → adopted (user clicked ✅, used in ad)
//            or skipped (❌, kept for audit but not used).
//
// Cross-refs into other collections:
//   - related_batch_session_id → kv_upload_assets (which batch this was for)
//   - related_youtube_video_id → kv_youtube_uploads (when an image is paired
//     with a specific YT video for ad construction)
//   - used_in_ads → array of ad_resource_name (filled when create-ad consumes
//     this creative; lets us answer "how many ads used this copy?")
export async function adCreativesColl(): Promise<Collection<AdCreativeDoc>> {
  const c = await getMongo();
  return c.db(DB()).collection<AdCreativeDoc>(safe('kv_ad_creatives'));
}

// ---- doc shapes (mirror what sync-monitor-metrics.mjs writes) ----

export type PaidDailyDoc = {
  date: string;          // 'YYYY-MM-DD' (UTC, per PAIDDAILY convention)
  app: string;           // 'newsbreak' | 'lite'
  network: string;       // 'facebook ads' | 'google adwords' | 'apple search' | 'aura' | ...
  impressions: number | null;
  clicks: number | null;
  installs: number | null;
  activates: number | null;
  spend: number | null;
  spend_after_rebate: number | null;
  cpm: number | null;
  cpi: number | null;
  cpa: number | null;
  effective_cpa: number | null;
  synced_at: Date;
};

export type GoogleCampaignDoc = {
  campaign_id: string;
  login_customer_id: string;
  campaign_name: string | null;
  status: string | null;          // 'ENABLED' | 'PAUSED' | 'REMOVED' | ...
  range: 'last_7_days';
  spend: number | null;           // dollars (already divided from cost_micros)
  impressions: number | null;
  clicks: number | null;
  conversions: number | null;
  synced_at: Date;
};

// ----- v0.3 ads-monitor doc shapes (per PRD-monitor v0.3) -----
// Convention: each doc keyed by (date, app, level_id) tuple for upsert idempotency.
// "app" matches our project's target_app values (oxygeon, aigeon, newsbreak, ...).

export type MetaCampaignDailyDoc = {
  date: string;              // 'YYYY-MM-DD'
  app: string;               // 'oxygeon' | 'aigeon' | 'newsbreak' | ...
  account_id: string;        // FB ad account, e.g. 'act_754526775716315'
  campaign_id: string;
  campaign_name: string | null;
  status: string | null;     // 'ACTIVE' | 'PAUSED' | ...
  objective: string | null;
  spend: number | null;       // USD
  impressions: number | null;
  clicks: number | null;
  installs: number | null;    // mobile_app_install action
  cpm: number | null;
  ctr_pct: number | null;
  cpi: number | null;
  synced_at: Date;
};

export type MetaAdsetDailyDoc = {
  date: string;
  app: string;
  account_id: string;
  campaign_id: string;
  adset_id: string;
  adset_name: string | null;
  status: string | null;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  installs: number | null;
  cpm: number | null;
  ctr_pct: number | null;
  cpi: number | null;
  synced_at: Date;
};

export type GoogleAdgroupDailyDoc = {
  date: string;
  app: string;
  customer_id: string;       // e.g. '4193454580'
  campaign_id: string;
  campaign_name: string | null;
  adgroup_id: string;
  adgroup_name: string | null;
  status: string | null;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  conversions: number | null; // Google: install if UAC, varies for other types
  synced_at: Date;
};

export type AmplitudeDailyDoc = {
  date: string;
  app: string;
  platform: string;          // 'android' | 'ios' | 'web'
  metric: string;            // 'active' | 'new' | 'event:<event_name>'
  value: number;             // user count / event count
  synced_at: Date;
};

export type SyncStatusDoc = {
  name: string;
  started_at?: string;
  finished_at?: string;
  paiddaily?: { rows: number; written: number; ok: boolean; error?: string };
  google?:    { campaigns: number; written: number; ok: boolean; error?: string };
  updated_at: Date;
};

// ----- /monitor/ask AI Q&A doc shapes -----

export type ChatRole = 'user' | 'assistant';

// One persisted chat session = one admin's ongoing conversation.
// Messages array stays denormalized (Mongo 3.4, no $push on nested arrays w/
// positional updates we trust) — we replace the whole `messages` field on each
// turn. Sessions are small (< 100 turns typical) so this is fine.
export type ChatSessionDoc = {
  session_id: string;          // uuid (client-generated, server-validated)
  username: string;            // admin who owns it (creator)
  title: string;               // auto-derived from first user message (truncated)
  messages: ChatMessage[];     // full conversation
  total_tokens: number;        // cumulative input+output across all turns
  total_cost_usd: number;      // cumulative cost
  created_at: Date;
  updated_at: Date;
  /**
   * v2026-05-28 · 字段在 type 上声明给全部 chat collection 共享,
   * 但**只有 kv_studio_chat_sessions 的读路径会启用 shared_with 放宽**。
   * 其他 3 个 chat app (agent-poc / monitor-ask / dispatch-ask) 保持 owner-only。
   * 详见 /studio/grant-access endpoint 和 /api/chat/sessions GET query。
   */
  shared_with?: string[];
  /** v2026-05-28 · 用户标签,搜索/归组用 (chat 升级主权数据库 · B 路径) */
  tags?: string[];
};

export type ChatMessage = {
  role: ChatRole;
  content: string;             // markdown for assistant, plain for user
  tool_calls?: ToolCallRecord[]; // assistant turn may have multiple tool calls
  created_at: Date;
};

export type ToolCallRecord = {
  id: string;
  name: string;
  input: Record<string, unknown>;
  output_summary: string;      // truncated string repr (full result not stored to save space)
  rows_returned?: number;
  truncated?: boolean;
  ok: boolean;
  error?: string;
  duration_ms: number;
};

// Per-turn audit log: one doc per user→assistant turn. Used for cost tracking,
// debugging bad answers, and (future) optimizing system prompt / tool list.
export type ChatAuditDoc = {
  session_id: string;
  username: string;
  turn_index: number;          // 0-based within session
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
  created_at: Date;
};

// kv_ad_creatives doc — see adCreativesColl() comment for design rationale.
export type AdCreativeType = 'image' | 'copy' | 'video' | 'youtube';
export type AdCreativeDecision = 'pending' | 'adopted' | 'skipped' | 'regenerated';

export type AdCreativeDoc = {
  creative_id: string;             // uuid, used as front-end key + chat fence id
  type: AdCreativeType;
  // Display payload — what to show in chat preview card.
  // For image: thumbnail_url (S3) + original_url (S3 full-res). Browser <img>.
  // For copy: copy_text (no thumbnail).
  // For video: thumbnail_url + video_url + duration_secs.
  // For youtube: thumbnail_url + youtube_url + video_id.
  thumbnail_url?: string | null;
  original_url?: string | null;
  copy_text?: string | null;       // for type=copy: { headline, description, cta }
  copy_payload?: {
    headline?: string;
    description?: string;
    cta?: string;
    [k: string]: unknown;
  } | null;
  // Generation context
  prompt?: string;
  model?: string;                  // 'fal-ai/flux-pro' | 'claude-sonnet-4-6' | etc.
  meta?: Record<string, unknown>;  // ratio, size, tone, ... — type-specific
  // Cross-references
  related_batch_session_id?: string | null;
  related_youtube_video_id?: string | null;
  related_asset_id?: string | null;  // kv_upload_assets._id
  // Decision lifecycle
  decision: AdCreativeDecision;
  decided_by?: string | null;
  decided_at?: Date | null;
  decision_reason?: string | null;
  // Usage tracking — populated when create-ad uses this creative
  used_in_ads?: string[];          // ad_resource_name array
  // Audit
  created_by: string;              // username (agent runner)
  created_at: Date;
};

// kv_youtube_uploads schema — written by ad-upload-google `youtube` subcommand
// after a successful upload. The skill is the source of truth on schema; this
// type is a read-only view used by the dispatch UI + agent tool.
export type YoutubeUploadDoc = {
  source_url_hash: string;     // sha256 hex of source .mp4 URL — dedup key
  source_url: string;          // original .mp4 source (e.g. https://i.prt.news/<hash>.mp4)
  youtube_video_id: string;    // 11-char YouTube id
  youtube_url: string;         // canonical https://youtu.be/<id>
  privacy: 'unlisted' | 'private' | 'public' | string;
  customer_id: string;         // Google Ads customer id this was uploaded for
  meta?: {
    title?: string;
    duration?: number;         // seconds
    [k: string]: unknown;
  };
  uploaded_at: Date;
};
