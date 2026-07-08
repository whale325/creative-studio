# creative-studio v2 技术方案 — 对齐 create-prototype（8f40a4f）

> 日期：2026-06-05 ｜ 蓝本：`apps/agentic_asset/docs/plans/2026-06-04-studio-create-prototype.html`（commit 8f40a4f）
> 状态：**技术方案（未实现）**，待拍板 IA 后进入编码

---

## 0. 第一性原理

线上 `studio.vibix.ai` 现在是「即梦单输入框」版（jimeng-replica 蓝本）。create-prototype 是「创作工坊」版——**功能密度更高**：除了生成，还有**后期剪辑、批量、历史/二次编辑闭环**。

本质要补的不是 UI，是**三块新能力**：① 服务端**视频剪辑**（ffmpeg）② **批量**生成 ③ **历史→二次编辑**闭环。其余（图生图/首尾帧/参考）是把已有网关能力接通。

> 地基已核实：Mac mini 有 **ffmpeg 8.0.1**（`/opt/homebrew/bin/ffmpeg`）→ 剪辑可落地。

---

## 1. 现状 vs 原型 gap

| 能力 | 线上现状 | create-prototype | 差距 |
|---|---|---|---|
| 文生图 / 文生视频 | ✅ | ✅ | 无 |
| 多任务异步 + 队列 | ✅ | ✅(批量卡) | 批量入口 |
| 资产库 + 上传入库 | ✅ | ✅ | 无 |
| 真人审核 | ✅ | ✅(locked) | 现状更强 |
| Agent 多轮 | ✅(claude 方案卡) | ✅(参数卡) | 无 |
| **后期剪辑**(拼接/字幕/BGM/封面/裁比例/水印) | ❌ | ✅ 剪辑卡 | **净新 · 最重** |
| **批量生成**(最多 40) | ❌ | ✅ 批量卡 | **净新** |
| **历史面板 + 二次编辑** | 半(列表有，无独立面板/回填) | ✅ | 净新(前端为主) |
| 图生图 i2i / 参考生图 | ❌ | ✅ | 接 editImage(已就绪) |
| 首尾帧 first_last | 半(skillMode 占位) | ✅ | 接通 |

---

## 2. IA 决策（核心分叉 · 先拍这个）

create-prototype 是**三栏工具软件**（左控制台 / 中画布 / 右资产+历史）；线上是**即梦会话流**。二者心智不同。

| 方案 | 描述 | 取舍 |
|---|---|---|
| **A. 全面转三栏**（忠于原型） | 重做布局成 控制台+画布+资产/历史 | 功能密度高；但**推翻已上线的即梦版**，弃用大量工作 |
| **B. 即梦框为主 + 新能力挂 rail**（推荐渐进） | 保留即梦输入框/Agent；把**剪辑/批量/历史**做成 rail 上的独立视图（生成已有，加「剪辑」「批量」「历史」入口） | 不弃现有；增量上线；每块可独立交付 |
| C. 混合：会话主舞台 + 右侧常驻资产/历史抽屉 | 即梦框 + 右栏资产/历史常驻 | 介于两者 |

> **推荐 B**：线上已跑通，三块新能力都能**独立挂进去**，不返工。剪辑/批量本质是「拿生成结果再加工」，天然是会话/队列的下游，不需要三栏才能做。最终拍板权在你。

下文技术方案对 A/B 都适用（后端不变，仅前端挂载点不同）。

---

## 3. 能力技术方案

### A. 后期剪辑（ffmpeg pipeline）— 最重

**目标操作**（原型剪辑卡）：拼接 · 加字幕 · 配 BGM · 换封面 · 裁 9:16 · 加水印。

**架构**：异步剪辑任务（仿生成任务模型）
```
POST /api/studio/edit
  body: { clips:[url...], ops:{ concat:bool, ratio?:"9:16", subtitles?:[{text,start,end}],
          bgm_url?:string, watermark_url?:string, watermark_pos?, cover_url?:string } }
  → 落 kv_studio_edit_jobs (status=queued) → 后台 ffmpeg → 转存 NB → status=completed
GET /api/studio/edit/[jobId]  → 轮询(同生成)
```

**ffmpeg 落地**（每步对应 filter）：
| 操作 | ffmpeg 手段 |
|---|---|
| 拼接 | 同编码→concat demuxer；异编码→`concat` filter 重编码 |
| 裁比例 9:16 | `scale` + `crop`/`pad`（保证 1080×1920 等） |
| 加字幕 | `drawtext`（简单）或烧录 ASS `subtitles`（带样式/时间轴） |
| 配 BGM | `-i bgm` + `amix`（混原声）或替换音轨 + `volume` + 按时长 loop/trim |
| 加水印 | `overlay`（PNG，可定位四角） |
| 换封面 | mp4 poster：`-frames:v 1` 抽封面图 或附 cover 缩略 |

**执行模型**：v1 在 route 内**同步跑 ffmpeg**（短片 maxDuration 300s 够）；P1 抽**后台 worker**（launchd 轮询 kv_studio_edit_jobs 的 queued，跑 ffmpeg，写回）——解决长视频/并发。

**前置/风险**：
- ffmpeg 临时文件走 `/tmp`（Mac mini 主盘够）；大文件清理 `finally`。
- 字幕中文字体：drawtext 需指定 CJK 字体路径（系统 `/System/Library/Fonts/PingFang.ttc`）。
- 时长/并发：单 job 串行 ffmpeg，多 job 排队（worker 限并发 1-2，剪辑吃 CPU）。

---

### B. 批量生成（最多 40）

```
POST /api/generate/batch
  body: { items:[{ prompt, kind, mode?, model?, params? } ...] }  // cap 40
  → 校验权限(视频门控逐条) → 循环复用现有生成逻辑创建 N 个 task → 返回 [taskId...]
  → 视频任务前端各自轮询(已有机制)
```
- 复用 `/api/generate` 的 POST 核心（抽成 `createGenTask(session, spec)` 共享函数）。
- 限流：批量按 username 单独配额（如 40/批，3 批/5min）。
- 前端：批量卡（N 行进度），用现有 task 轮询驱动。
- 来源：手填多条 / 从主题列表 / 从历史"重新生成"批量。

---

### C. 历史面板 + 二次编辑闭环

- **后端已有** `GET /api/generate`（按 canSeeAll 看全/看自己）。新增可选 `?kind=&limit=&cursor=` 分页。
- **前端**：rail「历史」视图 / 右栏「历史」tab：每条 = 缩略 + prompt + 模型 + 时间 + 操作（二次编辑 / 重新生成 / 图生视频 / 投放）。
- **二次编辑**：点历史/资产 → 把 `prompt + params + kind/mode` **回填进输入框/控制台**（前端状态载入），或喂进 Agent 让它改。已有部分（refs/agent），补"载入 params"。

---

### D. 图生图 / 参考生图 / 首尾帧（接通已有网关）

| 模式 | 后端 | 状态 |
|---|---|---|
| 图生图 i2i / 局部重绘 / 扩图 | `editImage`（gpt-image-2 `/v1/images/edits`，含 mask） | **已就绪**，差前端选图+(可选)mask 画布 |
| 参考生图 ref | seedream 多图参考 或 editImage 首图 | 接通 |
| 首尾帧 first_last | 视频 content 两图 first_frame/last_frame | 已建 mode，差前端两槽 + skillMode 已埋 |

mask 画布（局部重绘精确选区）= 独立较重 UI 件，P2。无 mask 的整图编辑 P1 即可上。

---

## 4. 新增数据模型 / 接口

**集合**（kv_ 前缀）：
- `kv_studio_edit_jobs` — 剪辑任务：`{clips, ops, status, progress, output_url, upstream/err, username, created_at...}`
- （批量不单独建集合，复用 kv_studio_gen_tasks，可加 `batch_id` 字段分组）

**接口**：
- `POST /api/studio/edit` · `GET /api/studio/edit/[jobId]`（剪辑）
- `POST /api/generate/batch`（批量）
- `GET /api/generate?kind=&limit=&cursor=`（历史分页，扩展现有）
- 图生图：复用 `POST /api/generate`，kind=image + mode=i2i/ref + 参考图 → 路由到 editImage

**共享重构**：把 `/api/generate` POST 核心抽成 `lib/studio/create-task.ts#createGenTask(session, spec)`，供单发 + 批量复用。

---

## 5. 分期

| 阶段 | 范围 | 交付 |
|---|---|---|
| **P0** | 历史面板 + 二次编辑回填 · 批量生成（复用现有，最快见效） | 历史视图 + 批量卡 |
| **P1** | 后期剪辑 MVP（拼接 + 裁比例 + 加字幕 + 水印，route 内同步 ffmpeg） · 图生图(无 mask) · 首尾帧前端 | /api/studio/edit + 剪辑卡 |
| **P2** | 剪辑后台 worker（长视频/并发）+ 配 BGM/换封面 · mask 画布(局部重绘/扩图) · 三栏 IA(若选 A) | worker + mask UI |

---

## 6. 风险 / 前置

- **剪辑 CPU/时长**：ffmpeg 重编码吃 CPU，长片慢 → worker 限并发 + 进度回写；中文字幕需指定 CJK 字体。
- **批量配额/成本**：40 条视频 = 大额 token + 时间 → 配额 + 二次确认。
- **IA 抉择**未定前不动前端大布局（先做后端 + 可挂载的模块）。
- 临时文件、并发清理；剪辑产物同样 24h 链问题 → 立即转存 NB。

---

## 7. 拍板结论（2026-06-05 锁定）
- **IA = A · 全面转三栏**（忠于 create-prototype）：前端**重做**成 左控制台 / 中画布 / 右资产+历史，替换当前即梦单框 UI。后端全部复用。
- **先做 P0：历史 + 批量**。
- 剪辑范围（P1）：待 P0 后再定。

## 8. P0 任务拆解（IA=A · 历史+批量）

> P0 = 把 create-prototype 三栏布局**复刻成 React**（替换现 StudioApp）+ 接通历史面板 + 批量。后端只新增「批量」一个接口。

| # | 任务 | 类型 | verify |
|---|---|---|---|
| 1 | `lib/studio/create-task.ts` 抽 `createGenTask(session, spec)` 共享核心（从 /api/generate 提炼） | 后端重构 | 单发仍 200 + 真出图 |
| 2 | `POST /api/generate/batch`（items[≤40] → 循环 createGenTask，逐条视频权限门控） | 后端新增 | 批量提交返回 N 个 taskId；bethany 视频条 403 |
| 3 | 三栏 React 外壳：顶 图片/视频 + 表单/Agent；左控制台(复用现有表单/Agent)；中画布(结果+缩略+操作)；右 资产库/历史 tab | 前端重做 | build 绿 + 渲染对 |
| 4 | 历史面板：GET /api/generate → 列表(缩略+prompt+模型+时间) + 二次编辑(回填 prompt/params 进控制台) | 前端 | 点历史 → 控制台载入 |
| 5 | 批量卡：右键/入口提交多条(手填 or 从历史"重新生成")→ N 行进度(复用 task 轮询) | 前端 | 批量 3 条并行跑 |
| 6 | 部署 Mac mini + 端到端验证 + (可选)vitest 给 createGenTask/batch 限额 | 验收 | 线上跑通 |

风险：三栏重做会替换已上线即梦 UI；建议先 build 绿 + smoke 再 kickstart，避免再次服务崩。
