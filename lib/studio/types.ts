// Script Studio 类型 — 投流钩子剧本(信息密度向,服务 NewsBreak / local-all).
// Generation/edit 由对话 agent 产出(见 prompt.ts 的 JSON 契约);存库到 kv_scripts.

export type AppKey = 'newsbreak' | 'local-all';

export type HookKey =
  | 'breaking' | 'weather' | 'safety' | 'deals' | 'community'
  | 'stat' | 'infogap' | 'urgent' | 'curio' | 'utility';

export type ToneKey = 'urgent' | 'suspense' | 'direct' | 'empathy' | 'contrast';

export const HOOK_KEYS: readonly HookKey[] = [
  'breaking', 'weather', 'safety', 'deals', 'community',
  'stat', 'infogap', 'urgent', 'curio', 'utility',
];

/**
 * 视频分类.docx · 维度五 — 人物出镜拍摄分类
 * 决定真人出镜方式 / 镜头视角 / 台词呈现形式,直接指挥拍摄方。
 * - ugc      : 单人直面镜头 (自拍口播) — 适配:油价唠嗑、单人科普
 * - action   : 动作穿插旁白 (边行动边解说) — 适配:通勤、加油站、整理书包
 * - duo      : 双人对话访谈 (同框问答) — 适配:天气问答、便民双人科普
 * - street   : 街头随机采访 (路人纪实) — 适配:市井温情、邻里见闻
 */
export type FilmingKey = 'ugc' | 'action' | 'duo' | 'street';

/**
 * 视频分类.docx · 维度六 — 视频画面包装分类(开篇素材 + 版式特效合并)
 * 决定开场镜头来源 + 全屏版式包装,直接指挥剪辑/后期。
 * - hook-shock : 强Hook应急开篇,冲突紧张镜头起手 — 灾害/抢劫/突发火灾
 * - broll      : 主题实景 B-roll 开篇,纪实空镜 — 油价/亲子/暖心
 * - ai-gen     : AI 剧本生成画面,无实拍 — 全品类备用,含动画/地图/犯罪点位
 * - radio      : 无线电电波版式 (电波动效/频段跳动字幕) — 警用无线电/火灾监听
 * - weather    : 天气弹窗资讯版式 (气象弹窗/温度动态) — 极端天气/暴雨通勤
 * - tv         : 电视新闻播报版式 (电视台边框/滚动字幕) — 山火疏散/AQI/治安通报
 */
export type PackagingKey = 'hook-shock' | 'broll' | 'ai-gen' | 'radio' | 'weather' | 'tv';

export const FILMING_KEYS: readonly FilmingKey[] = ['ugc', 'action', 'duo', 'street'];
export const PACKAGING_KEYS: readonly PackagingKey[] = ['hook-shock', 'broll', 'ai-gen', 'radio', 'weather', 'tv'];

/**
 * 维度七 — 体裁(v2026-06-30 · 18 个真实新闻类爆款逆向新增)
 * 决定整片的「是否真人出镜 + 镜头密度」这个头号 fork,直接决定镜头数与结构选型。
 * 真实数据:两种体裁都赢 —— 真人口播体(真人代言 CPI4.75/spend89792)vs
 * 叙事蒙太奇体(罪犯地图主流,最佳 CPI4.20)。这是比 filming/packaging 更上位的选择。
 * - talking-head : 真人口播体 — 2-8 镜 direct-to-camera 自拍口播,靠真人建信任
 * - montage      : 叙事蒙太奇体 — 18-23 镜纯 AI 电影感快切,无真人,靠氛围+悬念,零版权风险
 */
export type FormatKey = 'talking-head' | 'montage';
export const FORMAT_KEYS: readonly FormatKey[] = ['talking-head', 'montage'];

/**
 * 视频分类.docx · 维度二 — 文案叙事结构分类
 * 决定剧本 4 段的展开公式,直接约束 agent 的文案推进路径。
 * - crisis      : 紧急险情强钩子 → 用户风险后果 → 产品核心功能 → 下载行动引导
 * - first-person: 第一人称场景铺垫 → 突发痛点 → 产品解决 → 真实种草
 * - duo-qa      : 双人一问一答抛痛点 → 引出产品优势 → 收尾下载号召
 * - pain-point  : 日常消费痛点吐槽 → 隐性福利难获取 → 产品一键解决 → 引导下载
 * - psa         : 官方/权威提醒 → 拆解用户切身危害 → 产品便民防护 → 免费下载
 * - warmth      : 市井暖心故事开篇 → 升华人情温情 → 平台聚合同类 → 引导看更多
 */
export type StructureKey = 'crisis' | 'first-person' | 'duo-qa' | 'pain-point' | 'psa' | 'warmth';

/**
 * 视频分类.docx · 维度三 — 营销功能卖点分类
 * 决定 proof 段必须强推哪个产品功能,避免 agent 只报信息不卖产品。
 */
export type SellpointKey =
  | 'weather-alert' | 'disaster-sync' | 'local-life' | 'policing-radio'
  | 'env-health' | 'commute-smart' | 'community-hub';

export const STRUCTURE_KEYS: readonly StructureKey[] = ['crisis', 'first-person', 'duo-qa', 'pain-point', 'psa', 'warmth'];
export const SELLPOINT_KEYS: readonly SellpointKey[] = [
  'weather-alert', 'disaster-sync', 'local-life', 'policing-radio',
  'env-health', 'commute-smart', 'community-hub',
];

export const STRUCTURE_LABELS: Record<StructureKey, { icon: string; label: string; formula: string }> = {
  'crisis':       { icon: '🚨', label: '危机紧迫式', formula: '险情钩子 → 风险后果 → 产品功能 → 下载引导' },
  'first-person': { icon: '👤', label: '亲历自述式', formula: '第一人称场景 → 突发痛点 → 产品解决 → 真实种草' },
  'duo-qa':       { icon: '💬', label: '双人问答式', formula: '甲乙抛痛点 → 产品优势 → 下载号召' },
  'pain-point':   { icon: '😩', label: '痛点诉苦式', formula: '消费痛点吐槽 → 难获取 → 产品一键解决 → 下载' },
  'psa':          { icon: '📢', label: '便民科普式', formula: '官方提醒 → 切身危害 → 产品防护 → 免费下载' },
  'warmth':       { icon: '🤗', label: '暖心引流式', formula: '市井故事 → 升华温情 → 平台聚合 → 看更多' },
};

export const SELLPOINT_LABELS: Record<SellpointKey, { icon: string; label: string; hint: string }> = {
  'weather-alert':  { icon: '⛈',  label: '天气预警',     hint: '极端天气预告 · 精准定位 · 短时风雨' },
  'disaster-sync':  { icon: '🚒', label: '灾害官方同步', hint: '政府消防警报 · 疏散区域查询' },
  'local-life':     { icon: '🏘', label: '本地生活',     hint: '低价油站 · 本地优惠 · UGC 资讯' },
  'policing-radio': { icon: '👮', label: '安全警务',     hint: '警用无线电 · 犯罪地图 · 突发现场' },
  'env-health':     { icon: '🌿', label: '环境健康',     hint: '分时 AQI · 分区空气 · 家校通知' },
  'commute-smart':  { icon: '🚦', label: '通勤交通',     hint: '路况预警 · 智能路线 · 事故预判' },
  'community-hub':  { icon: '👥', label: '社区社交',     hint: '1 英里资讯 · 邻里动态 · 失物论坛' },
};

/**
 * 视频分类.docx · 维度一 — 内容题材标准化 7 类分组
 * 主题快选 chip 从"零散词"升级为"题材组 + 子主题",避免用户找不到入口。
 * 每组带推荐的 hook + tone + filming + packaging + structure + sellpoint,
 * 点子主题 chip = 一键填满 6 维(mini-preset),解决"主题不联动钩子"的 UX 摩擦。
 */
export type TopicGroup = {
  id: string;
  emoji: string;
  label: string;          // 例:"极端灾害"
  hookDefault: HookKey;
  toneDefault: ToneKey;
  filmingDefault: FilmingKey;
  packagingDefault: PackagingKey;
  structureDefault: StructureKey;
  sellpointDefault: SellpointKey;
  topics: string[];       // 该类下高频子主题
};

export const TOPIC_GROUPS: readonly TopicGroup[] = [
  {
    id: 'disaster', emoji: '🌪', label: '极端灾害',
    hookDefault: 'breaking', toneDefault: 'urgent',
    filmingDefault: 'action', packagingDefault: 'radio',
    structureDefault: 'crisis', sellpointDefault: 'disaster-sync',
    topics: ['龙卷风预警', '山林大火疏散', '飓风路径', '冰雹突袭', '暴雨突发灾害'],
  },
  {
    id: 'weather', emoji: '⛈', label: '天气预警',
    hookDefault: 'weather', toneDefault: 'urgent',
    filmingDefault: 'duo', packagingDefault: 'weather',
    structureDefault: 'duo-qa', sellpointDefault: 'weather-alert',
    topics: ['冰雹预警', '今夜暴雨', '高温预警', '寒潮来袭', '雷暴大风'],
  },
  {
    id: 'safety', emoji: '🔒', label: '城市安全',
    hookDefault: 'safety', toneDefault: 'urgent',
    filmingDefault: 'ugc', packagingDefault: 'radio',
    structureDefault: 'first-person', sellpointDefault: 'policing-radio',
    topics: ['街头抢劫预警', '本地犯罪地图', '楼宇火灾', '入室盗窃', '警用无线电现场'],
  },
  {
    id: 'deals', emoji: '💰', label: '民生省钱',
    hookDefault: 'deals', toneDefault: 'direct',
    filmingDefault: 'ugc', packagingDefault: 'broll',
    structureDefault: 'pain-point', sellpointDefault: 'local-life',
    topics: ['本地油价', '生鲜便宜', '水电省钱', '通勤成本', '本地税务新政'],
  },
  {
    id: 'parent', emoji: '🌫', label: '亲子健康',
    hookDefault: 'utility', toneDefault: 'empathy',
    filmingDefault: 'action', packagingDefault: 'tv',
    structureDefault: 'psa', sellpointDefault: 'env-health',
    topics: ['学区 AQI', '儿童健康防护', '家校空气质量', '过敏季预警', '校车通勤天气'],
  },
  {
    id: 'community', emoji: '👥', label: '邻里社区',
    hookDefault: 'community', toneDefault: 'empathy',
    filmingDefault: 'street', packagingDefault: 'broll',
    structureDefault: 'psa', sellpointDefault: 'community-hub',
    topics: ['社区论坛见闻', '宠物走失', '道路施工通知', '邻里活动', '同城爆料'],
  },
  {
    id: 'warmth', emoji: '🤗', label: '城市温情',
    hookDefault: 'curio', toneDefault: 'empathy',
    filmingDefault: 'street', packagingDefault: 'ai-gen',
    structureDefault: 'warmth', sellpointDefault: 'community-hub',
    topics: ['市井暖心小事', '陌生人善意', '邻里包容', '街头救助', '社区温情'],
  },
  {
    id: 'commute', emoji: '🚗', label: '通勤出行',
    hookDefault: 'urgent', toneDefault: 'direct',
    filmingDefault: 'action', packagingDefault: 'broll',
    structureDefault: 'first-person', sellpointDefault: 'commute-smart',
    topics: ['早高峰路况', '今晚停电', '突发事故', '暴雨避堵', '智能避堵'],
  },
];

export const FORMAT_LABELS: Record<FormatKey, { icon: string; label: string; hint: string }> = {
  'talking-head': { icon: '🗣️', label: '真人口播体', hint: '2-8 镜 · 真人 direct-to-camera 自拍口播 · 靠真人建信任' },
  'montage':      { icon: '🎬', label: '叙事蒙太奇体', hint: '18-23 镜 · 纯 AI 电影感快切无真人 · 靠氛围悬念 · 零版权风险' },
};

export const FILMING_LABELS: Record<FilmingKey, { icon: string; label: string; hint: string }> = {
  ugc:    { icon: '🤳', label: 'UGC 自拍口播',     hint: '第一人称近距离 · 单人独白' },
  action: { icon: '🚶', label: '动作 + 旁白',      hint: '边行动边解说 · 开车/加油/整理' },
  duo:    { icon: '👯', label: '双人同框问答',     hint: '甲乙一问一答 · 生活化对话' },
  street: { icon: '🎤', label: '街头随机采访',     hint: '路人实拍 · 纪实感' },
};

export const PACKAGING_LABELS: Record<PackagingKey, { icon: string; label: string; hint: string }> = {
  'hook-shock': { icon: '⚡', label: '强Hook 应急开篇', hint: '冲突紧张镜头起手 · 灾害/治安' },
  'broll':      { icon: '🎞', label: 'B-roll 实景空镜', hint: '纪实切入 · 油价/亲子/暖心' },
  'ai-gen':     { icon: '🪄', label: 'AI 剧本生成画面', hint: '无实拍 · 动画/地图/复古影像' },
  'radio':      { icon: '📻', label: '无线电电波版式',  hint: '电波动效 · 警用无线电/火灾' },
  'weather':    { icon: '⛈', label: '天气弹窗版式',    hint: '气象弹窗 + 风力/温度数据' },
  'tv':         { icon: '📺', label: '电视新闻版式',    hint: '电视台边框 + 滚动字幕' },
};

/**
 * 高频组合 preset · 视频分类.docx 6 维交叉的"配方"
 * 用户首屏只看到 preset,展开高级才看到 6 维原始选项。
 * 每个 preset = 主题方向 hint + 推荐 hookKey + tone + filming + packaging。
 */
export type ScriptPreset = {
  id: string;
  emoji: string;
  label: string;
  hint: string;          // 一行说明,告诉用户什么时候选这个
  topicSuggest?: string; // 主题建议(也可留空,让用户写)
  genre: HookKey;
  tone: ToneKey;
  filming: FilmingKey;
  packaging: PackagingKey;
  structure: StructureKey;
  sellpoint: SellpointKey;
};

export const SCRIPT_PRESETS: readonly ScriptPreset[] = [
  {
    id: 'disaster-radio',
    emoji: '🌪',
    label: '极端灾害 · 电波警报',
    hint: '龙卷风/山火/暴雨预警 · 危机式 · 警用无线电版式',
    topicSuggest: '龙卷风预警',
    genre: 'breaking', tone: 'urgent', filming: 'action', packaging: 'radio',
    structure: 'crisis', sellpoint: 'disaster-sync',
  },
  {
    id: 'weather-popup',
    emoji: '⛈',
    label: '天气预警 · 弹窗版式',
    hint: '暴雨/冰雹/通勤天气 · 双人问答 · 天气弹窗',
    topicSuggest: '冰雹预警',
    genre: 'weather', tone: 'urgent', filming: 'duo', packaging: 'weather',
    structure: 'duo-qa', sellpoint: 'weather-alert',
  },
  {
    id: 'safety-radio',
    emoji: '🔒',
    label: '城市安全 · 警用电波',
    hint: '抢劫/治安/犯罪地图 · 亲历自述 · 警用无线电',
    topicSuggest: '街头抢劫预警',
    genre: 'safety', tone: 'urgent', filming: 'ugc', packaging: 'radio',
    structure: 'first-person', sellpoint: 'policing-radio',
  },
  {
    id: 'deals-ugc',
    emoji: '💰',
    label: '省钱实惠 · UGC 唠嗑',
    hint: '油价/水电/生鲜优惠 · 痛点诉苦 · 第一人称',
    topicSuggest: '本地油价省钱',
    genre: 'deals', tone: 'direct', filming: 'ugc', packaging: 'broll',
    structure: 'pain-point', sellpoint: 'local-life',
  },
  {
    id: 'parent-aqi',
    emoji: '🌫',
    label: '亲子健康 · 电视播报',
    hint: '学区 AQI / 儿童健康 · 便民科普 · 电视新闻版式',
    topicSuggest: '学区空气质量预警',
    genre: 'utility', tone: 'empathy', filming: 'action', packaging: 'tv',
    structure: 'psa', sellpoint: 'env-health',
  },
  {
    id: 'community-street',
    emoji: '👥',
    label: '邻里社区 · 街头采访',
    hint: '同城爆料/失物/施工 · 便民科普 · 街头纪实',
    topicSuggest: '社区论坛见闻',
    genre: 'community', tone: 'empathy', filming: 'street', packaging: 'broll',
    structure: 'psa', sellpoint: 'community-hub',
  },
  {
    id: 'commute-action',
    emoji: '🚗',
    label: '通勤便民 · 动作旁白',
    hint: '事故/路况/避堵 · 亲历自述 · 开车边讲',
    topicSuggest: '早高峰路况',
    genre: 'urgent', tone: 'direct', filming: 'action', packaging: 'broll',
    structure: 'first-person', sellpoint: 'commute-smart',
  },
  {
    id: 'warmth-ai',
    emoji: '🤗',
    label: '城市温情 · AI 画面',
    hint: '街头暖心/陌生人善意 · 暖心引流 · AI 生成画面',
    topicSuggest: '市井暖心小事',
    genre: 'curio', tone: 'empathy', filming: 'street', packaging: 'ai-gen',
    structure: 'warmth', sellpoint: 'community-hub',
  },
];

// agent 产出 / 客户端渲染的单个剧本变体. 投流钩子结构:
// HOOK(0-3s) → 信息冲击/利害 → 紧迫/可信 → CTA + 分镜数.
export type ScriptVariant = {
  id: string;
  genre: HookKey;
  badge?: string;       // 钩子强 / 信息密 / 差异化 等小标签
  hook: string;
  impact: string;
  proof: string;
  cta: string;
  // 双语对照(v2026-06-22):agent 生成英文文案时同时给中文翻译,卡片英文在上、
  // 中文小字在下,方便不懂英文的创作者阅读理解。可选,老数据无中文则只显英文。
  hook_zh?: string;
  impact_zh?: string;
  proof_zh?: string;
  cta_zh?: string;
  // 情绪曲线(v2026-06-30 · 真实爆款逆向归纳补缺):整片连续负→正情绪弧线
  // (如"焦虑→好奇→安心→行动")。原方法论只有分段功能标签、无连续 arc,7 个真实
  // 爆款 7/7 都有情绪弧线——这是爆款的核心。可选,老数据无则不显。
  emotion_arc?: string;
  shots: number;
  /**
   * v2026-05-28 · 视频分类.docx 6 维补全 — 这 4 个字段从"产线指令"角度
   * 告诉下游 (拍摄/剪辑/AI 生成画面/agent 文案展开公式) 怎么落地这条剧本。
   * 可选,老数据兼容。详见 FILMING_LABELS / PACKAGING_LABELS / STRUCTURE_LABELS / SELLPOINT_LABELS。
   */
  filming?: FilmingKey;
  packaging?: PackagingKey;
  /** 维度二 · 文案叙事公式(约束 4 段如何展开) */
  structure?: StructureKey;
  /** 维度三 · 营销卖点(约束 proof 段强推哪个产品功能) */
  sellpoint?: SellpointKey;
  /** 维度七 · 体裁(真人口播 vs 叙事蒙太奇,头号 fork,决定镜头数) */
  format?: FormatKey;
};

// 生成配置(配置区 → 首条生成消息).
export type GenerateConfig = {
  topic: string;
  genres: HookKey[];
  app: AppKey;
  duration: number;     // 20 / 25 / 30 (正文,CTA 另加)
  count: number;        // 变体数 2-4
  tone: ToneKey;
  /** 可选 · 整批变体的默认出镜方式 */
  filming?: FilmingKey;
  /** 可选 · 整批变体的默认视觉包装 */
  packaging?: PackagingKey;
  /** 可选 · 整批变体的默认叙事公式 */
  structure?: StructureKey;
  /** 可选 · 整批变体的默认营销卖点 */
  sellpoint?: SellpointKey;
};

// kv_scripts 持久化文档.
export type ScriptDoc = {
  _id?: any;
  topic: string;
  app: AppKey;
  duration: number;
  tone: ToneKey;
  genres: HookKey[];
  variants: ScriptVariant[];
  created_by: string;
  /**
   * Other usernames the script is explicitly shared with (read access).
   * Admin can populate this when saving / via PATCH later. Listing API
   * returns scripts where created_by === me OR me ∈ shared_with OR I am admin.
   * Empty array = private to creator.
   */
  shared_with?: string[];
  created_at: Date;
  updated_at: Date;
  model?: string;
  // 来源会话(可选,用于回溯对话编辑历史)
  source_session_id?: string;
};

export const HOOK_LABELS: Record<HookKey, { icon: string; label: string }> = {
  breaking:  { icon: '🚨', label: '本地突发预警' },
  weather:   { icon: '⛈', label: '天气灾害' },
  safety:    { icon: '🔒', label: '安全犯罪' },
  deals:     { icon: '💰', label: '省钱实惠' },
  community: { icon: '👥', label: '社区邻里' },
  stat:      { icon: '📊', label: '数字震撼' },
  infogap:   { icon: '🔍', label: '信息差' },
  urgent:    { icon: '⏰', label: '时效紧迫' },
  curio:     { icon: '👀', label: '猎奇八卦' },
  utility:   { icon: '🛠', label: '实用工具' },
};
