export const IMAGE_MODEL_DEFAULT = 'gpt-image-2';

export const SEEDANCE_MODELS = {
  fast: 'doubao-seedance-2-0-fast-260128',
  standard: 'doubao-seedance-2-0-260128',
} as const;

export type GenKind = 'image' | 'video';
export type GenMode = 't2i' | 'i2i' | 'ref' | 't2v' | 'mm' | 'i2v' | 'first_last' | 'edit';
export type GenStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'pending_review';

export type GenReference = {
  type: 'image' | 'video' | 'audio';
  url: string;
  role?: string;
  asset_id?: string;
  realperson_id?: string;
};

export type GenParams = {
  ratio?: string;
  duration?: number;
  resolution?: string;
  size?: string;
  n?: number;
  generate_audio?: boolean;
  watermark?: boolean;
  seed?: number;
  quality?: string;
};

export type EditStep = {
  op?: string;
  type?: string;
  args?: Record<string, unknown>;
  [key: string]: unknown;
};

export type GenTaskDoc = {
  _id?: unknown;
  kind: GenKind;
  mode: GenMode;
  model: string;
  name?: string;
  prompt: string;
  params: GenParams;
  references: GenReference[];
  username: string;
  status: GenStatus;
  progress?: number;
  outputs?: string[];
  upstream_url?: string;
  upstream_task_id?: string;
  error?: string | null;
  usage?: { total_tokens?: number; [key: string]: unknown };
  created_at: Date;
  updated_at: Date;
  completed_at?: Date | null;
  conversation_id?: string;
  batch_id?: string;
  shared_with?: string[];
  pending_realperson_id?: string;
  steps?: EditStep[];
  [key: string]: unknown;
};

export type StudioAssetDoc = {
  _id?: unknown;
  username: string;
  kind: 'image' | 'video' | 'audio' | 'person';
  url: string;
  name?: string;
  label?: string;
  mime?: string;
  source?: string;
  default_prompt?: string;
  tags?: string[];
  realperson_id?: string;
  created_at: Date;
  updated_at?: Date;
  [key: string]: unknown;
};

export type RealPersonStatus = 'submitted' | 'pending' | 'approved' | 'rejected';

export type RealPersonDoc = {
  _id?: unknown;
  name?: string;
  submitted_by: string;
  status: RealPersonStatus;
  photo_urls: string[];
  volcano_asset_id?: string | null;
  volcano_asset_library_id?: string | null;
  default_prompt?: string;
  tags?: string[];
  review_comment?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: Date | null;
  created_at: Date;
  updated_at?: Date;
  [key: string]: unknown;
};

export type CloneTaskDoc = {
  _id?: unknown;
  username: string;
  status: GenStatus;
  video?: string;
  mode?: string;
  results?: unknown[];
  created_at: Date;
  updated_at?: Date;
  [key: string]: unknown;
};

export type CloneTaskMode = 'baseline' | 'render';

export type CloneTaskResultItem = {
  index?: number;
  url?: string;
  clip_url?: string;
  frame_url?: string;
  prompt?: string;
  score?: number;
  [key: string]: unknown;
};
