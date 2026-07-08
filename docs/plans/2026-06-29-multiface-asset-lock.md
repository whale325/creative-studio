# 多人脸锁定实现计划 · asset:// 多模态

**Created:** 2026-06-29
**Status:** Plan(待 Kevin 确认 → 逐步实施)
**前置:** 多人脸锁定已**实测验证可行**(2026-06-29,证据 `/Volumes/kv_virus/.../20260629_asset_multiface_PROOF`)
**正解(记忆 `reference_seedance_multiface_asset_scheme`):**
```
metadata.content = [
  {type:text, text:"图片1的女生与图片2的男生..."},
  {type:image_url, image_url:{url:"asset://<ID_A>"}, role:"reference_image"},
  {type:image_url, image_url:{url:"asset://<ID_B>"}, role:"reference_image"},
]
```

---

## 第一性原理

之前「锁定一个」封板基于**错误结论**(以为多脸锁不了)。实测证明能锁 → 反转。
根本矛盾:**单角色模型贯穿整条链**(gen_plan 每单元 `primary_char` 单个 → patchGenPlanFaces 单槽 → generate 单 asset_id → create_video 单 asset)。多人同框单元需要绑 N 个角色,各自 `asset://` 进 content。

**杠杆点:把这条链的「单」改成「多」。** 而非新造系统。

---

## 现状(已调研,2026-06-29)

| 层 | 现状 | 多脸就绪? |
|---|---|---|
| `bible.py` | 已给**每个**角色建 asset(character_bible.json 自带 asset_id) | ✅ 已就绪 |
| `gen_plan.py` | 每单元只取 `primary_char`(1 个)→ ref_char/ref_url/ref_asset_id 单个 | ❌ 单 |
| `generate.gen_unit` | 传单个 `asset_id` / `reference_image_url` | ❌ 单 |
| `gateway.create_video` | 单 asset_id 进 **metadata 顶层 + content 只放 text**(基于错误测试,实为错误实现) | ❌ 单 + 形态错 |
| `patchGenPlanFaces`(ts) | 按 ref_char 匹配单元主角,写单槽 ref_url/ref_asset_id | ❌ 单 |
| `clone-adapter`(ts) | CloneUnit.charIds[] 已多个;CloneCharacter 已带 faceId(asset) | ✅ 基本就绪 |
| CloneFacePicker + `lockedFaces()`(ts,Kevin 手改) | 每角色选脸,`faces[]` 数组已传 render/genstart | ✅ 已就绪 |
| UI「同框只能锁一个」提示(封板加的) | 误导,需撤 | ❌ 需撤 |

**结论:前端 + bible 已就绪,改动集中在 skill 后端 3 处 + patchGenPlanFaces + UI 提示。**

---

## 改动清单(依赖序)

### A. skill 地基(python)— 先做,可独立实测

**A1 · `gateway.create_video` 支持多 asset(核心)**
- 新增参数 `asset_ids: list[str] | None`
- 每个 asset_id → `{type:image_url, image_url:{url:f"asset://{id}"}, role:"reference_image"}` 进 **content**(非 metadata 顶层)
- **修正旧错误**:删掉「asset_id 进 metadata 顶层、content 只放 text」那条(实测失败的形态)
- 保留单 `asset_id` 入参向后兼容(内部归一到 asset_ids=[asset_id])
- 隐私回退逻辑:asset:// 不撞隐私拒(实测 200),回退分支只对 `reference_image_url`(裸 https)保留
- **验证:** 直接命令行调,两 asset → 成片两脸各锁(已验证过这个形态,移植进函数即可)

**A2 · `gen_plan.py` 每单元收集多角色**
- 每单元从 `primary_char`(单个)→ 收集该单元 shot_ids 涉及的**所有** char
- 写新字段 `ref_chars: [{char_id, asset_id, ref_url}]`(数组)
- 保留旧 `ref_char`/`ref_url`/`ref_asset_id` = 主角色(向后兼容 + clone_blueprint 显示)
- **验证:** 跑 gen_plan,双人单元的 ref_chars 含 2 个 char

**A3 · `generate.gen_unit` 传多 asset**
- 从单元 `ref_chars[]` 收集 asset_id → `asset_ids` 传 create_video
- 无 ref_chars(旧 plan)→ 回退单 asset_id(向后兼容)
- **验证:** generate 双人单元 → 成片两脸锁住

### B. creative-studio 接缝(ts)

**B1 · `patchGenPlanFaces` 支持多 face 写回单元**
- faces[] 按 charId 匹配单元 ref_chars[] 各自的 asset_id/faceUrl(不再只写主角单槽)
- **验证:** 前端选 2 脸 → gen_plan ref_chars 都被 patch

**B2 · `clone-adapter` 对齐**(多半已就绪,核对 charIds↔faces 映射)

### C. UI(ts)

**C1 · 撤「同框只能锁一个」提示**(StudioApp mm 提示 + 封板加的诚实文案)
**C2 · CloneFacePicker 多角色**(Kevin 已做大部分,核对每角色独立选 asset → lockedFaces 多条)

### D. 旁路(独立视频生成台,非 clone)

**D1 · `create-task.ts buildVideoContent`(两仓副本)** — StudioApp 多模态若也要真人多脸,同样改 asset://。**但这条线和 clone 流独立,可选/后做。**

---

## 与 Kevin 手改的对齐点(避免冲突)

- `clone-skill.ts` Kevin 加了 S3 转存 + mongo(genstart/genstatus 异步)→ 不动这部分,只在我加的 stage-job 旁边
- `CloneStudio.tsx` Kevin 重构成 baseline-first + face picker → C 步在他基础上加,不重写
- bible 异步 stage-job(本 session 已加)→ 保留,多角色不影响

---

## 验证标准(每步先红后绿 / 真出片)

- A1/A3: 真调云天双 asset → 抽帧肉眼两脸各锁(已有验证脚本范式)
- A2/B1: 单测 + 真 gen_plan.json 检查 ref_chars 数组
- 端到端: clone 流投喂双人原片 → 拆解 → 选 2 脸 → 出片两脸锁住
- 成本闸门: 每步 dry-run 先看,--max-gen 控量

---

## 范围 / YAGNI

- **做:** clone 流多脸锁定(A+B+C)
- **暂不做:** D(独立生成台多脸,另一条线);多于 9 脸(Seedance 上限);asset 复用缓存(每次重建可接受)
- **保留封板成果:** 单脸路径(向后兼容)、bible 异步、agentic_asset 空 url 防御

---

**Next:** Kevin 确认 → 从 A1(gateway 多 asset,地基)开始逐步实施,每步真验证。
