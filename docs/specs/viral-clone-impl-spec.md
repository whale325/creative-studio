# 爆款克隆 Phase B 真集成 · Spec

**Created:** 2026-06-27
**Status:** Spec(待用户审阅 → 进 AC)
**App:** `apps/creative-studio`(对外 AWS 部署)· **Skill:** `skills-hub/viral-shot-breakdown`
**设计真源:** 原型 `apps/creative-studio/docs/plans/2026-06-27-viral-clone-baseline-first.html`(已多轮验证 + 8 bug 修复)

> brainstorm 已在前序对话 + 原型迭代中完成,本 spec 直接固化验证过的设计。

---

## 1. 背景 / 目标

把「爆款克隆」从 Phase A(mock fixture)推进到 **Phase B(真集成)**:
1. **前端**:按已验证的 **baseline-first 5 步架构**重建 `CloneStudio`(替换现有 Phase A 的 4 步版)。
2. **后端**:建 API 路由,通过 **subprocess 调用** `viral-shot-breakdown` skill(对齐 CLAUDE.md「bot↔skills 走 CLI subprocess」)。
3. **契约对齐**:把 skill 输出的 `blueprint.json` / `gen_plan.json` / `character_bible.json` / `fidelity` 结果,经 **adapter** 映射成前端 `CloneRun` 类型。

**第一性原理**:复刻度必须有「标准答案」—— 先忠实复刻原片拿基线分,达标才花大钱做替换变种。这条因果顺序是整个架构的脊柱。

---

## 2. 架构:baseline-first 5 步

| 步 | 名称 | 花钱 | skill 命令 | 产出/动作 |
|---|---|---|---|---|
| 1 | 投喂 | $0 | (上传/链接) | 视频入站 |
| 2 | 拆解 | $0 | `probe`→`transcribe`→`vision`→`synthesize` + `bible` | `blueprint.json` + `character_bible.json` |
| 3 | 蓝图(锁骨架+识别角色,**只读**) | $0 | `gen_plan` | `gen_plan.json`(units) |
| 4 | **复刻基线(拿标准答案)** | 花小钱 | `generate --units <代表1-2>`(不替换) + `fidelity` | 复刻度 vs 原片 → **gate** |
| 5 | 替换变种(达标后) | 花大钱 | `generate`(reference_image/asset_id 锁脸 + merged_prompt 改) | 新 app 广告 + 骨架保持度 |

**铁律**:第 3 步只读不改内容(否则基线不是"原片"会失真);所有替换(场景/文案/脸/品牌/删镜/补镜)在第 5 步;第 5 步在基线达标前**锁死**。

---

## 3. 前端(creative-studio)

### 3.1 重建 CloneStudio(替换 Phase A 4 步版)
按原型落地,**StudioShell 已有 `clone` tab(admin-gated)** 不变,重写 `CloneStudio.tsx`:
- 步骤条 5 步;第 5 步在 `basePassed` 前锁死(step rail lock + `go()` 拦截)。
- **第 3 步**:三轨时间轴 + 单元只读视图(原片 scene/vo 只读)+ 角色识别(只读,本单元视角:数量/主配/缺席置灰)。gauge=骨架预估。
- **第 4 步**:选 1–2 代表单元 → 生成复刻基线 → 复刻度 vs 原片 + 达标判决 gate。gauge=复刻度 vs 原片。
- **第 5 步**:完整富编辑器 —— 时间轴 + 单元编辑器(场景/文案可编辑 + 删/加长/弱化 + AI补镜)+ 角色映射卡(选脸器接资产库 + 锁脸,本单元视角)+ 品牌CTA。gauge=骨架保持度。

### 3.2 必须内建的 8 个交互正确性(原型红队已修,代码必须带)
1. 角色卡随选中单元动态(数量/主配/缺席)—— 第3步+第5步都要
2. 闸门不可绕过:改代表单元/删单元 → `basePassed=false` 锁回第5步
3. gate 计算在生成回调里,不在 render 里(StrictMode 安全)
4. 重走彻底还原(含被删/AI补镜的单元)
5. 删单元清理悬空引用,不崩溃
6. AI补镜真插单元 + 门控
7. 无死变量
8. 选脸选择持久化,重渲染不丢

### 3.3 选脸器(已有 CloneFacePicker,接现有资产库)
复用 Phase A 已建的 `CloneFacePicker`(真接 `/api/create/realperson` + `/api/create/assets`)。Phase B 把选中的脸(realperson/asset 的 url/asset_id)回填到角色,**透传给后端 generate 作 reference_image/asset_id 锁脸**。

---

## 4. 后端 + 契约对齐(核心)

### 4.1 调用方式:subprocess
新增 API 路由,Node `child_process` 调 `viral-shot-breakdown/run <subcmd> <video> [args]`,读 `<run>/*.json` 产物。**admin-only**(getSession + role check,与同目录路由一致)。环境:`VSB_PYTHON` + skill 的 `scripts/.env`(ICLOUDSKY_API_KEY + FAL_KEY)。

### 4.2 skill 输出契约(真实字段,adapter 据此映射)
- `blueprint.json` = `{video, spec, shots:[{shot_id,t_start,t_end,dur,frame,shot_size,camera,scene,subjects,on_screen_text,emotion,vo,role_in_funnel,t2v_prompt,negative}]}`
- `character_bible.json` = `{characters:[{char_id,desc,ref_url,asset_id,source,shot_ids}]}`
- `gen_plan.json` = `{video,spec,units:[{unit_id,beat,shot_ids,unit_dur,gen_duration,merged_prompt,negative,ref_char,ref_url,ref_asset_id,rep_frame}]}`
- `fidelity` = `fidelity.py score_pair(orig,gen)` → JSON 分数(复刻度)
- `generate.py` `--units / --first / --max-gen / --fidelity-min`,用 gen_plan 的 reference_image_url/asset_id 锁脸,DRY-RUN 默认。

### 4.3 adapter:skill JSON → 前端 CloneRun
`adaptRun(blueprint, gen_plan, character_bible) → CloneRun`:
- `units` ← gen_plan.units(id 由 unit_id 派生 A/B/C…;beat←beat;shotsLabel← shot_ids 映射 blueprint 镜头;dur←unit_dur;odur← blueprint 对应 beat 段原时长;scene←merged_prompt;vo← 单元内 shots 的 vo 拼接;lock← 运镜/情绪;charIds← 单元内 subjects 聚类的 char_id)
- `chars` ← character_bible.characters(id←char_id;rep/faceUrl← ref_url/asset_id;lock← asset_id 存在)
- `origBeats` ← blueprint 按 role_in_funnel 聚的段时长

### 4.4 API 路由(建议)
- `POST /api/create/clone/ingest`(投喂:存视频路径,启动拆解)
- `GET /api/create/clone/run?id=`(拉 blueprint+gen_plan+bible → adaptRun → CloneRun)
- `POST /api/create/clone/baseline`(第4步:generate 代表单元 + fidelity → 复刻度)
- `POST /api/create/clone/render`(第5步:generate 全片带替换 → 骨架保持度)
全部 admin-only。生成类默认 **PAUSED/DRY-RUN**,真出片需显式标志 + 预算护栏。

---

## 5. 约束 / 风险

- **skill 是 untracked 草稿,本地 gateway key 失效(有效在 EC2)**(见记忆 `viral_shot_breakdown_skill` / `anthropic_key_exhausted_route_icloudsky`)。→ **adapter 对样本 JSON 单测**(用真实字段构造 fixture);**live skill 调用端到端测试推迟到有 key 的环境**(EC2)。
- 长生成撞 Cloudflare 100s(记忆 `create_vibix_intermittent_stall`)→ 异步 job + 轮询,不同步阻塞。
- 成本:基线小钱 + 变种大钱,gate 卡中间;`--max-gen` 硬上限;默认 dry-run。
- 对外安全:mock/内测 admin-gated,真出片预算护栏 + PAUSED 默认。

---

## 6. 范围 / YAGNI

**做**:5 步前端重建 + 4 个 API 路由 + adapter + 选脸透传锁脸 + adapter 单测。
**不做(Phase C+)**:多变种 A/B 批量、复跑 v2 管理、跨 session 任务持久化队列、真出片的大规模并发压测。

---

## 7. 验收方向(详见 AC)

- 5 步流程走通,第5步基线达标前锁死
- adapter 把真实形状 skill JSON 正确映射成 CloneRun(单测覆盖)
- API 路由 admin-gated + dry-run 默认
- 8 个交互正确性全部成立
- harness:tsc + vitest + build 全绿;live skill 调用在有 key 环境验证(标注)
