// 爆款发现 · 候选池数据模型(kv_studio_discover)
// 内部源(自家赢家 winner / 自家爆款库 mylib / 精选 curated)+ 外部源(PipiAds)统一落这。
// 选中「拆这条」→ video_ref 当 path/url 喂现有 ingest → 进拆解,现有 5 步零改动。

export type DiscoverSource = 'winner' | 'mylib' | 'pipiads' | 'curated';
export const DISCOVER_SOURCES: readonly DiscoverSource[] = ['winner', 'mylib', 'pipiads', 'curated'];

// 目标 app(过滤用):现有 newsbreak/local-all + 新增 drama/crimeradar/bible/newsletter。
export type DiscoverApp = 'newsbreak' | 'local-all' | 'drama' | 'crimeradar' | 'bible' | 'newsletter';
export const DISCOVER_APPS: readonly DiscoverApp[] = ['newsbreak', 'local-all', 'drama', 'crimeradar', 'bible', 'newsletter'];

export interface DiscoverDoc {
  _id?: any;
  video_ref: string;          // 服务器本地路径 or 可下载 URL —— 喂 ingest 用
  thumb_url?: string;
  title?: string;
  source: DiscoverSource;
  app: DiscoverApp;
  topic?: string;             // 题材(罪犯地图/天气雷达…)
  platform?: string;          // google/meta/tiktok/facebook
  cpi?: number | null;        // winner 有;mylib/pipiads 可空
  spend?: number | null;      // 数值(投放花费)or 缺省
  external_metric?: string;   // pipiads 展示用(如 "1.2M views"),数值指标缺时的文本兜底
  hot_signal?: boolean;       // 甜点标(低 CPI + 高 spend)
  saved_by?: string;          // mylib:收藏人
  saved_tag?: string;         // mylib:来源标签(自己上传/投放过/拷贝同事/PipiAds收藏)
  external_id?: string;       // pipiads video_id(去重 + 详情缓存键)
  downloadable?: boolean;     // pipiads:video_ref 是否可下载喂拆解(AC-16 实测填);false=仅信息
  discovered_at: Date;
  updated_at: Date;
}

// 甜点判定:CPI 优秀且 spend 达规模。阈值和 scriptwriter 新闻类 benchmark 对齐(google CPI≤5 好)。
export function isSweetSpot(cpi?: number | null, spend?: number | null): boolean {
  return cpi != null && spend != null && cpi <= 5 && spend >= 20000;
}
