# PRD · 爆款发现(create.vibix 爆款拆解 Step 1 内嵌)

- **日期**:2026-07-01
- **原型**:`docs/plans/2026-07-01-viral-discovery-ui-prototype.html`(交互已定稿,主题改**白色简洁**)
- **范围**:P1(自家赢家 + 自家爆款库内部源)+ PipiAds 外部搜索
- **集成**:现有 `apps/creative-studio` · CloneStudio 第 1 步「投喂」内加 tab,现有 5 步零改动

---

## 1. 目标 / 第一性原理

拆解/克隆的价值 = 复刻**已被市场验证的赢家**。现在系统假设"用户已知道拆哪条";本功能把入口从"手动碰运气贴链接"变成**数据驱动选种**:在投喂步内加「从发现选」,选中一张爆款卡 = 等价于填入视频 → 无缝进拆解。

## 2. 范围内 / 范围外

**范围内(本期)**
- CloneStudio Step 1 加第三输入 tab「从发现选」(白色简洁)
- 四源分区:`自家赢家`(投放 CPI/spend 排行)· `自家爆款库`(用户收藏/上传)· `趋势·PipiAds`(外部搜索)· `精选`(占位·诚实空态)
- `kv_studio_discover` 候选池(studio 库,kv_ 前缀)
- `GET /api/create/discover`(内部源读池)+ `POST /api/create/discover/search`(代理 PipiAds MCP)
- 第四批交付 18 条导入脚本 → 灌 kv_studio_discover(source=winner)
- 选中「拆这条」→ 复用现有 ingest → 进第 2 步
- PipiAds 卡「☆收藏进自家爆款库」+ 自家爆款库「＋上传/收藏」

**范围外(后续)**
- 精选源真数据(P3)· ad-monitor 自动同步(P3)· 素材库爬取
- 多 app enum 扩展(drama/crimeradar/bible/newsletter)——本期 app 选择器先列出,数据按 app 标签过滤,新 app 无数据即诚实空态

## 3. 数据模型 · `kv_studio_discover`(studio 库)

```
{
  _id, video_ref,            // 服务器本地路径 or 可下载 URL(喂 ingest 用)
  thumb_url, title,
  source: 'winner'|'mylib'|'pipiads'|'curated',
  app: 'newsbreak'|'local-all'|...,   // 归属 app(过滤用)
  topic,                     // 题材
  platform: 'google'|'meta'|'tiktok'|'facebook',
  cpi?: number, spend?: number,       // winner 有;mylib/pipiads 可空
  hot_signal?: boolean,      // 甜点标(低CPI+高spend)
  saved_by?, saved_tag?,     // mylib:来源标签(上传/拷贝/PipiAds收藏)
  external_id?,              // pipiads video_id(去重/详情缓存)
  discovered_at, updated_at
}
索引:{source, app, topic} · {external_id}(去重)
```

## 4. API

- `GET /api/create/discover?app=&source=&topic=&sort=` → 读 kv_studio_discover(内部源)。sort=cpi(升)|spend(降)。source=curated 且无数据 → 返回空数组(前端诚实空态)。
- `POST /api/create/discover/search { app, keyword, region, platform, spendMin }` → 调 pipiads-mcp `search_ads`,结果 upsert 进池(external_id 去重,3 天内详情免费复用),返回卡片。**先返回预估 credit,前端确认后才真搜**。
- `POST /api/create/discover/favorite { id }` → 把一条(PipiAds)标记 source=mylib(收藏进库)。
- 复用现有 `POST /api/create/ingest`:发现卡的 video_ref 当 path/link 喂,零改动。

## 5. UI(白色简洁 · 匹配 create.vibix 现有 light 主题)

- Step 1 三 tab:`贴链接 | 传路径 | 从发现选(NEW)`
- 从发现选:`目标 app 下拉` + `源分段控件` + `排序切换(甜点CPI↑/跑量spend↓)` + `题材 chip`
- PipiAds 源 → 切成搜索栏(关键词+地区+平台+spend + credit 预估 + 搜索按钮)
- 卡片:缩略图(hover 播放)· CPI 三色码 · 甜点标 · 「拆这条」· PipiAds 卡带「☆收藏」
- 自家爆款库:首格「＋上传/收藏进库」+ 来源标签卡
- 诚实空态:无数据明示"该源/题材暂无",不塞 mock

## 6. 验收标准(可机器验证)

| AC | 描述 | 优先级 | 测试类型 |
|---|---|---|---|
| AC-01 | Step 1 出现「从发现选」tab,点击展开发现区 | P0 | E2E |
| AC-02 | 目标 app 下拉含 6 app;切换按 app 过滤候选 | P0 | E2E |
| AC-03 | 源分段:自家赢家/自家爆款库/趋势·PipiAds/精选 可切,PipiAds 切成搜索模式 | P0 | E2E |
| AC-04 | 自家赢家:GET discover 返回第四批导入数据,默认 CPI↑ 排序 | P0 | integration |
| AC-05 | 排序切换 spend↓ 重排;题材 chip 过滤生效 | P0 | E2E |
| AC-06 | 甜点标:低CPI+高spend 卡显示 🍬(hot_signal=true) | P1 | unit |
| AC-07 | CPI 色码:<5 绿 / 5-6 黄 / >6 红 | P1 | unit |
| AC-08 | 选中「拆这条」→ 调 ingest → 进第 2 步(video_ref 正确传入) | P0 | E2E |
| AC-09 | PipiAds 搜索:输关键词 → 显 credit 预估 → 确认 → 调 MCP search_ads → 结果入池去重 | P0 | integration |
| AC-10 | PipiAds 卡「☆收藏」→ favorite API → source 变 mylib | P1 | integration |
| AC-11 | 自家爆款库:首格「＋上传/收藏」+ 来源标签卡渲染 | P1 | E2E |
| AC-12 | 诚实空态:精选源/无数据 app 返回空 → 显"暂无",不出 mock 卡 | P0 | E2E |
| AC-13 | 第四批导入脚本:18 条 mp4+CPI/spend/题材 正确 upsert 进 kv_studio_discover | P0 | integration |
| AC-14 | kv_studio_discover 只写 studio 库、kv_ 前缀(守铁律) | P0 | lint/integration |
| AC-15 | 白色简洁主题:与现有 create.vibix light 主题一致(无暗色残留) | P1 | E2E/视觉 |
| AC-16 | PipiAds video_ref 可下载性:search 结果能拿到可喂 ingest 的视频(验证性 AC,失败则标"仅信息") | P0 | integration |

**统计**:P0 × 10 · P1 × 6 · 共 16 AC。测试类型:E2E 7 / integration 6 / unit 2 / lint 1。

## 7. 关键风险

- **AC-16 PipiAds 视频可下载性**:未知项,用 500 免费 credit 先实测 `search_ads`+`get_ad_detail` 返回结构。若拿不到可下载视频 → PipiAds 源降级为"仅信息展示 + 手动找源",不阻塞 P1 内部源闭环。
- **PIPIADS_API_KEY**:需从 pipispy.com 拿(Kevin 手动获取),不代登录。key 缺失 → PipiAds 源显"未配置",内部源正常。
