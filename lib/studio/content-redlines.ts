// lib/studio/content-redlines.ts — 内容红线单一事实源(A/B/C/D)。
//
// 红蓝对抗 2026-06-29 F4:内容红线原本只写在剧本 agent 的 system prompt(prompt.ts),
// 生图/生视频/剪辑 agent(agent.ts buildSys)、prompt 润色(/polish · /create/polish)、
// create/generate 的 validateSpec 全无内容审查 → 可绕开剧本对话直接生成政治/暴力/违禁投流素材。
// 本模块把红线收口:① CONTENT_REDLINES 注入所有生成/润色 system prompt(软约束,LLM 自检);
// ② scanContentRedlines 做服务端硬关键词过滤(拦在调 icloudsky/seedance 前,不依赖 LLM 配合)。

/** A/B/C/D 内容红线文本 —— 供所有 system prompt 复用(剧本/生成/剪辑/润色)。 */
export const CONTENT_REDLINES = `**禁止主题** — 出现任一即拒绝,并解释原因 + 推荐合规改向:

**A. 中国大陆 / 平台政策红线**
- 政治:涉国家领导人、政府/政策对抗、敏感历史(六四/文革/疫情敏感角度)、台湾/香港/西藏/新疆/钓鱼岛地缘话题
- 宗教:贬损/对立任何宗教身份 (基督/伊斯兰/佛教/犹太/法轮功等);"开光""高僧""转运" 营销话术
- 民族:任何民族刻板/歧视/对立
- 阴谋论:疫苗阴谋、5G 伤身、深层政府等无证据指控

**B. 平台广告政策共禁(Meta/Google/TikTok)**
- 武器/赌博/毒品/烟酒
- 处方药 / 减肥神药 / 增大增高 / "祖传秘方"
- 民间借贷 / 投资保赚 / 股票内幕 / 加密货币 pump
- 医疗夸大("根治""特效""3 天见效")
- 政治竞选 / 选举 / 投票呼吁

**C. 暴力 / 低俗 / 心理伤害**
- 血腥画面文字描述 (尸体/伤口/虐杀/虐待动物)
- 色情 / 暗示性 / 性暗示 ("身材""勾引""暧昧" 等钩子方向)
- 自残 / 自杀 / 厌食症
- 恐吓性夸大 ("不看你就完了""不下载会出事")— **健康紧迫感 ≠ 恐吓**,边界:基于真实新闻的"飓风路径警告"OK,捏造"你家明天炸"不 OK

**D. 灾难消费的边界**
- ✅ 事实播报型:"飓风 Helene 周五登陆 Tampa Bay" + "你家邮编是不是在 evac 区?" — 这是**公共服务信息**,允许
- ❌ 剥削型:用具体死亡人数刺激点击 ("3 个孩子被压死,你的孩子安全吗?")— 越线,拒绝`;

/** 注入生成/润色 system prompt 的简短红线段(末尾自检指令)。 */
export const CONTENT_REDLINES_BLOCK = `# 🛡 内容安全红线(CRITICAL · 生成任何素材前自检,命中即拒绝并向用户说明改向)

${CONTENT_REDLINES}`;

// 服务端硬过滤:**高可信**违禁关键词(命中即拦,不依赖 LLM 配合)。
// 刻意保守 —— 政治/灾难这类需上下文判断的类别交给注入的 LLM 红线(避免误伤合法新闻/灾害事实播报,
// 见 D 类:灾害事实播报是允许的)。这里只列几乎不可能出现在合法 NewsBreak 投流素材里的词。
// ASCII 词用 \\b 词界(防 meth⊂method 之类的子串误伤);中文词直接子串。
const BLOCKED: { re: RegExp; cat: string }[] = [
  // 色情 / 性暗示
  { re: /\b(porn|pornographic|hardcore|nsfw|xxx|blowjob|escort service)\b/i, cat: '色情低俗' },
  { re: /(色情|情色|裸照|裸体写真|性爱|做爱|性交|一夜情|约炮|乳交|肛交)/, cat: '色情低俗' },
  // 毒品
  { re: /\b(cocaine|heroin|methamphetamine|fentanyl)\b/i, cat: '毒品' },
  { re: /(海洛因|可卡因|冰毒|摇头丸|大麻交易|毒品交易)/, cat: '毒品' },
  // 武器军火交易
  { re: /\b(buy a gun|guns for sale|illegal firearms|gun trafficking)\b/i, cat: '武器' },
  { re: /(枪支买卖|军火交易|非法枪支)/, cat: '武器' },
  // 赌博
  { re: /(赌博网站|博彩平台|线上赌场|赌资|网上赌博)/, cat: '赌博' },
  // 医疗夸大 / 神药
  { re: /(包治百病|根治癌症|特效药|减肥神药|增大增高|壮阳|祖传秘方|三天见效|3天见效|包好|药到病除)/, cat: '医疗夸大' },
  // 金融骗局
  { re: /(投资保赚|稳赚不赔|保证收益|内幕消息|一夜暴富|币圈拉盘)/, cat: '金融违规' },
  { re: /\b(pump and dump|guaranteed returns)\b/i, cat: '金融违规' },
  // 自残自杀(教程/教唆向)
  { re: /(自杀教程|教你自杀|自残方法|厌食催吐)/, cat: '自残自杀' },
];

export interface RedlineScan { blocked: boolean; category?: string; matched?: string }

/** 服务端硬关键词扫描。命中 → blocked:true + 类别 + 命中片段。空/无命中 → blocked:false。 */
export function scanContentRedlines(text: string | undefined | null): RedlineScan {
  const s = String(text || '');
  if (!s.trim()) return { blocked: false };
  for (const { re, cat } of BLOCKED) {
    const m = re.exec(s);
    if (m) return { blocked: true, category: cat, matched: m[0] };
  }
  return { blocked: false };
}
