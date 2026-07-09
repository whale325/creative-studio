# 后期剪辑「参考图片参数识别」Spec

**Created:** 2026-07-04  
**Updated:** 2026-07-06  
**Status:** Implementable v1 / 加固现有实现  
**App:** `creative-studio` / 后期剪辑  
**入口:** 后期剪辑快捷动作 + 参考图片上传 + 动作入口勾选  
**目标:** 用户上传一张参考图片,并勾选要识别/迁移的动作入口,系统从参考图片中识别对应视觉参数,结构化为后期剪辑参数,再应用到主视频。

---

## 1. 背景 / 目标

### 1.0 当前 v1 基线

本轮基于现有参考图片识别 v1 继续加固,不推倒重做。现有基线已经包含后期剪辑页「参考图片」上传槽、动作入口勾选、`reference-image-style` planner/compiler、以及 `/api/create/edit/reference-image*` API。本 spec 是唯一需求源,用于把当前实现补齐到可验收状态。

本轮目标是完成 `$speckit-clarify -> $speckit-plan -> $speckit-tasks -> $speckit-implement` 的闭环:

- 用户上传主视频和参考图片。
- 用户勾选剪辑能力,不需要额外输入 prompt。
- 系统识别结构化参数,输出可确认编辑单。
- 可执行字段编译为当前 `video_agent` steps。
- 不可执行字段保留在 `action_results` / `unsupported_params` / `migration_note` 中,作为后续重构依据。

验收素材至少包含:

- 主视频:用于生成最终成片。
- 参考图片:用户从参考视频中截取的一帧或普通参考图。
- 可选附件:PIP/人像画中画等动作需要的真实素材。

模型失败策略:

- VL 不可用、超时或返回格式不稳定时,允许使用保守默认参数出单。
- 默认参数的 `confidence` 必须低于模型识别结果。
- 缺失或不可执行能力必须进入 `missing_inputs` / `unsupported_params` / `migration_note`,不能静默假装已支持。
- 返回前必须做 dry validation;当前 engine schema 不可接收的 step 不进入最终 `steps`。

原方案是「上传参考视频 -> 分析剪辑风格 -> 仿剪主视频」。该方向可表达完整剪辑节奏,但实现难度高且耗资源:需要视频抽帧、转写、镜头节奏识别、时间线对齐、复杂画中画分类、CTA 尾板识别,且一次性要求“尽可能还原”容易导致规划不稳定。

新方案降维为 **参考图片参数识别**:

1. 用户上传主素材视频。
2. 用户上传一张参考图片。若参考来自视频,页面提示「请在视频中截图参考帧后上传」。
3. 用户勾选要识别的动作入口:「加字幕」「POV」「画中画」。
4. 系统只识别被勾选能力对应的视觉参数。
5. 系统输出结构化参数和可确认编辑单。
6. 用户确认后,把这些参数应用到主视频。

核心变化:

- 参考输入从参考视频改为图片/截图,不再做视频抽帧。
- 用户显式勾选入口,不要求模型从参考图片里猜全部剪辑意图。
- 目标从“复刻完整视频剪辑”改为“提取参考图片中的可执行视觉参数”。
- 参考图片只作为参数识别依据,不会作为素材直接进入成片。

---

## 2. 用户体验

### 2.1 后期剪辑新增入口

后期剪辑页新增「参考图片」区域:

```text
🖼️ 参考图片
⊕ 上传参考图片
请在视频中截图参考帧后上传
用于识别已勾选动作的视觉参数,不会直接进入成片
```

在参考图片下方新增一组「动作入口」,用户勾选哪些动作,系统就只识别这些动作对应的参数。动作入口是可扩展的能力注册表,不是固定三项:

```text
[ ] 加字幕
[ ] POV
[ ] 画中画
```

推荐交互:

- 用户先上传参考图片。
- 若用户的参考来自视频,提示用户截取最能代表字幕/POV/画中画的参考帧后上传。
- 用户在下方动作入口中勾选一个或多个动作。
- 输入框可选补充口语要求,例如「字幕更大一点」「画中画放右下角」。
- 点击「识别参数」后,Agent 根据勾选动作动态返回结构化分析卡。
- 用户确认后执行剪辑。

### 2.2 动作入口组合方式

参考图片入口只承担静态视觉参数识别。MVP 只提供「加字幕」「POV」「画中画」。B-roll、特效、转场、BGM/音效、CTA 落地页依赖时间线、声音或尾段信息,单张图片无法可靠判断,不在参考图片动作入口中展示。

#### 示例 A: 上传参考图片 + 勾选「加字幕」

目的:识别参考图片中的字幕样式参数,并作为主视频字幕参数。

应识别:

- 字幕样式: plain / outline_shadow / viral_highlight / word_pop_highlight / drop_highlight 等
- 字幕位置: top / center / bottom / three_fifths / four_fifths,或归一化 `position_ratio`
- 字体大小: `font_size` 或 `font_size_ratio`
- 字体颜色: `color`
- 描边颜色与宽度: `stroke_color`, `stroke_width`
- highlight 颜色: `highlight_color`
- 每屏词数/行数: `words_per_page`, `max_lines`
- 大写风格: `uppercase`
- 背景框: `bg_box`, `bg_caption_color`

输出示例:

```json
{
  "selected_action_ids": ["subtitle"],
  "style_params": {
    "subtitle": {
      "style": "viral_highlight",
      "position": "four_fifths",
      "position_ratio": 0.80,
      "font_size_ratio": 0.052,
      "color": "#FFFFFF",
      "stroke_color": "#000000",
      "stroke_width": 8,
      "highlight_color": "#39FF5A",
      "words_per_page": 4,
      "uppercase": true,
      "confidence": 0.86
    }
  }
}
```

#### 示例 B: 上传参考图片 + 勾选「加字幕 + POV」

目的:识别参考图片中的字幕和 POV 样式参数,并应用到主视频。

除字幕参数外,还应识别:

- POV 文案区域位置: top / middle / bottom,或 bbox
- POV 字体大小、颜色、描边
- POV 背景框/贴纸/图标
- POV 与字幕的空间关系:是否需要避让字幕
- POV 推荐持续时间:默认 0-4s,可由用户补充覆盖

输出示例:

```json
{
  "selected_action_ids": ["subtitle", "pov_overlay"],
  "style_params": {
    "subtitle": { "style": "viral_highlight", "position_ratio": 0.80 },
    "pov_overlay": {
      "position": "top",
      "bbox": { "x": 0.08, "y": 0.06, "width": 0.84, "height": 0.12 },
      "font_size_ratio": 0.045,
      "color": "#FFFFFF",
      "stroke_color": "#000000",
      "stroke_width": 6,
      "bg_box": false,
      "icon": "warning",
      "start": 0,
      "end": 3,
      "confidence": 0.78
    }
  }
}
```

#### 示例 C: 上传参考图片 + 勾选「加字幕 + POV + 画中画」

目的:识别字幕、POV 和画中画参数。画中画只识别布局与处理方式,真实画中画素材仍来自用户上传的附件或后续选择。

除字幕和 POV 参数外,还应识别:

- 画中画位置: top_left / top_right / bottom_left / bottom_right / center,或 bbox
- 画中画尺寸: `width_ratio`, `height_ratio`
- 画中画形态: `image_pip` / `video_pip` / `person_cutout_pip` / `screen_pip` / `unknown`
- 画中画遮罩/样式: `mask_mode=rect|person_cutout|feathered_rect|chroma_key|large_window`
- 是否像人像抠图: `person_matting`
- 是否像绿幕/色键: `chroma_key_hint`
- 是否有圆角、阴影、边框、羽化边缘、透明度
- 字幕是否需要避让画中画: `avoid_regions`

输出示例:

```json
{
  "selected_action_ids": ["subtitle", "pov_overlay", "pip_overlay"],
  "style_params": {
    "subtitle": {
      "style": "viral_highlight",
      "position": "bottom",
      "avoid_regions": [{ "start": 3, "end": 6, "position_ratio": 0.5 }]
    },
    "pov_overlay": {
      "position": "top",
      "font_size_ratio": 0.045
    },
    "pip_overlay": {
      "classification": "person_cutout_pip",
      "mask_mode": "person_cutout",
      "position": "bottom_left",
      "bbox": { "x": 0.00, "y": 0.42, "width": 0.46, "height": 0.56 },
      "width_ratio": 0.62,
      "height_ratio": 0.56,
      "margin": 0,
      "person_matting": true,
      "rounded_corners": false,
      "shadow": false,
      "confidence": 0.82
    }
  }
}
```

### 2.3 Agent 回复形态

Agent 返回「参考图片参数识别卡」,而不是“参考风格仿剪卡”:

- 参考图片:文件名/缩略图
- 已选择动作:按用户勾选入口展示,例如字幕 / POV / 画中画 / 贴纸 UI
- 参数摘要:按动作注册表动态展示,例如字幕的样式/字号/位置/颜色,POV 的位置/图标/持续时间,画中画的位置/尺寸/处理方式
- 置信度:每个动作单独显示
- 缺口:参考图片无法判断的参数,例如持续时间、真实 PIP 素材、字幕内容
- 编辑单:映射到 `video_agent` steps

用户确认后再执行。

---

## 3. 功能架构

### 3.0.0 当前代码审计 / 实现差距

截至 2026-07-06,当前代码已有旧的「参考视频仿剪」路径,但本 spec 不再把参考视频作为目标能力,只保留「参考图片参数识别」主路径:

- `components/StudioApp.tsx` 目前只有 `editReference` 视频上传槽,触发条件依赖用户输入命中「参考视频/仿剪/百分百还原」等关键词;应替换为独立参考图片槽、动作勾选入口、结构化参数卡。
- `lib/studio/reference-style.ts` 负责旧链路 `reference_video_url -> keyframes/VL/caption_visual -> ReferenceStyleBlueprint -> steps`;新实现不要复用抽帧/参考视频规划链路,应新增轻量的 `reference-image-style`。
- `app/api/create/edit/reference-style/route.ts` 只接受 `reference_video_url`;新实现应新增 `/reference-image/actions`、`/reference-image/analyze`、`/reference-image/plan`,并让前端默认走新路由。
- `components/EditPanel.tsx` 已从 `/api/create/edit/modules` 拉取 video_agent pydantic JSON schema 生成模块表单,这是标准化模块 UI 的好基础,但缺少「参考图识别参数 -> 填充表单/生成 steps」桥接。
- `engine/service_app.py` 的 `/video_agent/modules` 已能暴露 `CONFIGS[name].model_json_schema()`,但返回值只有 `{name,schema}`。缺少 UI 文案、动作分组、素材需求、默认时间窗、字段单位、旧别名、可视分析字段等 action metadata。
- `video_agent` 已兼容 `cat_overlay` 与 `cta_overlay`,但目录仍是 `cat_overlay`。后续对外 action/module 名称应统一为 `cta_overlay`,旧 `cat_overlay` 仅作为兼容 alias。
- `pip_overlay` 当前执行 schema 使用 `video_path`,不支持图片 PIP;产品 schema 需要标准化成 `asset_path + asset_type`,并在执行层兼容旧 `video_path`。

因此本 spec 的实现不应只新增上传按钮;必须新增 **Reference Action Registry + Reference Image Analyzer + ActionResult -> EditStep planner** 三层。参考视频抽帧链路不进入 MVP,也不作为 Phase 目标。

### 3.0 标准化动作入口注册表

参考图片识别不应在代码里写死「字幕/POV/画中画」三种组合。应维护一个动作能力注册表,每个动作入口声明:

- `id`:稳定动作 id,尽量与 `video_agent` module 名一致
- `label`:前端展示文案
- `module`:最终映射到的 `video_agent` module
- `aliases`:旧 module/action 别名,例如 `cat_overlay -> cta_overlay`
- `category`:前端分组,例如 visual/text/audio/timeline/enhance
- `supports_reference_image`:是否可从单张图识别参数
- `source`:参数来源,例如 `reference_image` / `user_prompt` / `attachment` / `transcript` / `manual`
- `output_schema`:Analyzer 需要输出的结构化参数
- `engine_schema`:对应 `video_agent` pydantic JSON schema 的稳定版本或 hash
- `required_inputs`:执行前额外需要的素材,例如 PIP/B-roll/CTA/BGM 需要附件
- `default_timing`:参考图片无法判断时间时的默认时间窗
- `units`:字段单位,例如 px / ratio / seconds / hex / enum
- `conflict_rules`:与其他动作重叠时的处理方式
- `can_execute`:当前是否能生成可验证 `{module,config}` step
- `migration_note`:若当前模块字段不够标准化,记录需要重构的方向
- `refactor_required`:若现有 `video_agent` config 无法稳定表达该动作,必须重构模块而不是依赖 planner 拼接自由文本

目标是把「可剪辑动作」全部参数化,让参考图片识别、用户手动微调、Agent 大白话规划、最终 `video_agent` 执行都使用同一套 schema。

注册表示例:

```json
{
  "id": "pip_overlay",
  "label": "画中画",
  "module": "pip_overlay",
  "aliases": [],
  "category": "visual",
  "supports_reference_image": true,
  "required_inputs": ["pip_asset"],
  "default_timing": { "start": 3, "end": 6 },
  "units": { "bbox": "ratio", "width_ratio": "ratio", "start": "seconds" },
  "can_execute": true,
  "refactor_required": false,
  "migration_note": "执行层仍使用 video_path;应迁移为 asset_path + asset_type,并保留 video_path 兼容。"
}
```

### 3.0.1 参考图片输入模型

参考输入统一为图片。图片可以来自用户手动截取的视频截图,也可以是普通参考图,但系统不负责接收参考视频并抽帧。

```json
{
  "kind": "image",
  "url": "/uploads/ref.png",
  "label": "ref.png",
  "role": "style_reference"
}
```

规则:

- 单张参考图片:直接进入 analyzer,不做时间线推断。
- 多张参考图片:Phase 3 支持,但 schema 现在就保留 `references: ReferenceImage[]`。
- 参考媒介永远不能自动变成 PIP/B-roll/CTA 素材;执行素材必须来自 `attachments` 或用户确认。
- 若用户上传视频文件到参考图片入口,前端直接拒绝并提示:「请在视频中截图参考帧后上传图片」。

### 3.1 当前模块覆盖的动作入口

以下入口来自当前 `engine/src/video_agent/modules/post/*/config.py` 能力。MVP 可先显示常用入口,但 schema 设计必须覆盖完整模块参数。

| 动作入口 `id` | UI 文案 | module | 主要结构化参数 |
|---|---|---|---|
| `subtitle` | 加字幕 | `subtitle` | `style`, `font_size`, `font_family`, `color`, `highlight_color`, `stroke_color`, `stroke_width`, `bg_box`, `bg_caption_color`, `position`, `caption_windows`, `avoid_regions`, `uppercase`, `words_per_page`, `pov_text`, `hook_*` |
| `pov_overlay` | POV/顶部钩子 | `pov_overlay` | `povs[].text`, `start`, `end`, `position`, `stickers`, `screen_layout.occupied_zones`, `screen_layout.preferred_order` |
| `pip_overlay` | 画中画 | `pip_overlay` | `overlays[].video_path`, `start`, `end`, `position`, `width_ratio`, `margin`, `volume`, `person_matting`, `chroma_key` |
| `broll_overlay` | B-roll 叠加 | `broll_overlay` | `brolls[].asset_path`, `start`, `end`, `mode`, `fit`, `position`, `width_ratio`, `margin`, `opacity`, `volume` |
| `shot_replace` | 镜头替换 | `shot_replace` | `replacements[].asset_path`, `start`, `end`, `keep_main_audio` |
| `effects` | 定点特效 | `effects` | `triggers[].effect`, `intensity`, `duration_ms`, `match.time_ranges`, `match.words`, `match.punctuation`, `match.every_n_words`, `match.emphasis` |
| `transitions` | 转场 | `transitions` | `transitions[].at`, `transition`, `duration_ms`, `intensity`, `direction`, `sfx`, `sfx_volume` |
| `ui_overlay` | 贴纸/UI 卡片 | `ui_overlay` | `overlays[].text`, `start`, `end`, `kind`, `position`, `icon`, `accent_color`, `background_color`, `text_color` |
| `audio_mix` | BGM/音效 | `audio_mix` | `bgm.asset_path/name`, `bgm.start/end`, `volume`, `fade_in`, `fade_out`, `loop`, `duck_against_original`, `sfx[].at`, `sfx[].asset_path/name`, `duration`, `original_volume` |
| `cta_overlay` | CTA/落地页 | `cta_overlay` | `triggers[].words/time_ranges`, `asset_path`, `mode`, `asset_type`, `duration_ms`, `position`, `width_ratio`, `opacity`, `enter`, `tail_replace.asset_path`, `tail_replace.duration_s` |
| `voice_replace` | 换词/换声 | `voice_replace` | `replacements[].source/target`, `reference_audio`, `synthesize`, `splice`, `voice_id`, `model_id`, `stability`, `similarity_boost`, `style`, `speed`, `duck_volume`, `replacement_gain`, `video_timewarp`, `audio_mix_mode` |
| `lip_sync` | 唇形矫正 | `conditional_lipsync_fal` 或待新增 module | `segments[].start/end`, `person_talking`, `padding_s`, `model`, `source_audio`, `preserve_original_audio` |
| `trim` | 裁剪/保留片段 | `trim` | `segments[].start`, `segments[].end` |
| `color` | 调色 | `color` | `preset`, `brightness`, `contrast`, `saturation`, `gamma` |
| `volume` | 音量/响度 | `volume` | `volume`, `normalize` |
| `denoise` | 降噪 | `denoise` | `target`, `strength` |
| `stabilize` | 防抖 | `stabilize` | `shakiness`, `smoothing`, `zoom` |
| `silence_removal` | 去停顿 | `silence_removal` | `max_gap_s`, `keep_pad_s`, `trim_edges`, `language`, `whisper_model` |
| `filler_removal` | 去口头禅 | `filler_removal` | `fillers`, `padding_ms`, `language`, `whisper_model` |

`lip_sync` 当前不是标准 post module,但仓库已有 `engine/src/video_agent/scripts/conditional_lipsync_fal.py` 和 `apps/run_conditional_lipsync_fal.py`。本 spec 将其列为动作入口,实现时应优先标准化为 `modules/post/lip_sync/config.py` 或并入 `voice_replace` 后置步骤。

前端可以把 `audio_mix` 拆成「BGM」和「音效」两个入口以降低用户理解成本,但后端结构化输出仍统一落到 `audio_mix.bgm` 与 `audio_mix.sfx`。若需要稳定追踪 UI 入口,可使用 `bgm` / `sfx` 作为 `ui_action_id`,再在注册表中映射到同一个 module。

### 3.2 标准化参数模型

所有动作入口统一输出:

```json
{
  "action_id": "subtitle",
  "module": "subtitle",
  "enabled": true,
  "confidence": 0.86,
  "source": {
    "reference_image_url": "/uploads/ref.png",
    "evidence": ["black caption box", "pink bold text"],
    "bbox": { "x": 0.12, "y": 0.18, "width": 0.72, "height": 0.18 }
  },
  "params": {},
  "required_inputs": [],
  "missing_inputs": [],
  "step": { "module": "subtitle", "config": {} }
}
```

字段规则:

- `source.bbox` 全部使用 0-1 归一化坐标。
- 颜色统一使用 6 位 hex;若截图是半透明/rgba,在 `raw_style` 中保留原值,执行参数降级到可执行 hex。
- 时间统一用秒。参考图片无法提供时间时,由动作注册表给 `default_timing`。
- 所有附件路径统一保存在 `required_inputs` / `missing_inputs` 中,不得把参考图片自动塞进 `asset_path` 或 `video_path`。
- `step` 必须是当前 `video_agent` 可验证的 `{module,config}`;如果字段需要重构才能表达,先只输出 `params` 和 `migration_note`,不要生成不可执行 step。

### 3.2.1 参数归一化 / 分辨率换算规则

参考图片识别出的视觉参数必须先保存为比例,再根据主视频动态换算。禁止把参考图片像素值直接复制到主视频。

统一规则:

- `bbox.x/y/width/height`:始终相对参考画布归一化到 0-1。
- `position_ratio`:字幕/贴纸中心点的 y 轴比例,相对画布高度。
- `font_size_ratio`: `font_size / reference_height`。执行时优先用 `target_font_size = round(target_height * font_size_ratio)`。
- `stroke_width_ratio`:建议新增,等于 `stroke_width / reference_height`;执行时换算到目标视频,否则高分辨率/低分辨率之间描边会失真。
- `margin_ratio`:建议新增,替代固定 px margin;例如贴边画中画可为 0。
- 参考图片不输出时间比例;所有持续时间使用 registry `default_timing` 或用户补充要求。
- `color`:执行参数使用 6 位 hex;若识别到透明度,保存在 `raw_style.rgba` 和 `opacity`。

字幕换算示例:

```json
{
  "reference_canvas": { "width": 1080, "height": 1920 },
  "target_canvas": { "width": 720, "height": 1280 },
  "font_size": 92,
  "font_size_ratio": 0.0479,
  "target_font_size": 61,
  "stroke_width": 9,
  "stroke_width_ratio": 0.0047,
  "target_stroke_width": 6
}
```

若 Analyzer 只能估出像素值,Normalizer 必须补齐 ratio 字段;若无法取得参考尺寸,该动作 `confidence` 必须降级并标出 `missing_inputs:["reference_canvas"]`。

### 3.2.2 ActionResult 到可执行 step 的两阶段校验

Analyzer 输出的 `params` 不能直接当 engine config。必须经过两阶段:

1. `normalizeReferenceActionResult(result, source_meta, attachments)`:
   - 补齐比例/目标尺寸/默认时间窗。
   - 解析附件 role,生成 `missing_inputs`。
   - 处理动作冲突,例如 PIP bbox 与字幕 bbox 重叠时生成 `subtitle.avoid_regions`。
2. `compileActionResultToStep(result, engine_schema)`:
   - 只输出当前 `video_agent` schema 可通过 pydantic 校验的字段。
   - 对不支持字段写入 `migration_note` / `unsupported_params`,不得塞进 `config`。
   - 生成后在 Next 层或 engine `/plan` 层执行一次 dry validation。

返回结构建议:

```json
{
  "action_id": "subtitle",
  "module": "subtitle",
  "params": { "font_size_ratio": 0.052, "color": "#FFFFFF" },
  "normalized_params": { "font_size": 67, "color": "#FFFFFF" },
  "unsupported_params": { "background_opacity": 0.72 },
  "step": { "module": "subtitle", "config": { "font_size": 67, "color": "#FFFFFF" } },
  "validation": { "ok": true, "schema_version": "subtitle@2026-07-06" }
}
```

### 3.2.3 video_agent 模块标准化要求

后续 post module 新增/改造必须满足:

- 每个 module 只有一个 canonical name,例如 `cta_overlay`;历史拼写如 `cat_overlay` 只能作为 alias。
- `config.py` 是执行 schema 的唯一来源;Next 前端、Agent planner、reference analyzer 都从 registry 引用它,不得各自维护一份字段。
- 每个 module 提供 `module_metadata` 或等价 registry 元数据:label、category、required_inputs、supported_media、default_timing、conflict_rules、visual_extractable_fields。
- 复杂素材字段统一命名:
  - `asset_path`:图片/视频/音频通用本地或上传 URL。
  - `asset_type`: `image|video|audio|auto`。
  - 旧字段 `video_path` 继续兼容,但 analyzer/planner 新输出必须用 `asset_path`。
- 视觉布局字段统一命名:
  - `bbox` 用 0-1 比例。
  - `position` 用枚举。
  - `width_ratio/height_ratio/margin_ratio` 用比例。
- 时间字段统一为秒;参考图片无法判断精确时间线,必须来自默认时间窗、用户补充或附件/字幕转写推断。
- 每个 module 至少有一个 schema fixture,验证 Analyzer 输出经过 compiler 后能被 `CONFIGS[name].model_validate()` 接受。

本 spec 的 MVP 不要求一次性重构所有模块,但必须先建立 registry 和 compiler,让不标准的模块以 `migration_note` 暴露,避免把非标准字段默默丢失。

若现有 `video_agent` 参数不满足工程化自动剪辑,应重构模块 schema。判断标准:

- 同一语义在不同模块里字段名不同,例如 `video_path` / `asset_path` 混用。
- 只能靠 prompt 描述,无法被 pydantic schema 表达和校验。
- 只能用像素值,无法按主视频分辨率自适应。
- 缺少 bbox/ratio/anchor/z_index/timeline 等自动排版所需字段。
- 缺少 `missing_inputs` / `required_inputs`,导致参数卡看似可执行但运行时失败。
- 模块内部有隐式默认值,但 registry/分析卡无法展示和覆盖。

### 3.2.4 有利于自动化剪辑的标准参数

为支持 Agent 稳定规划、参考图片参数识别、手动微调、engine 校验,建议 video_agent post modules 逐步统一以下参数:

| 参数 | 类型/单位 | 适用模块 | 用途 |
|---|---|---|---|
| `asset_ref` | string | PIP/B-roll/CTA/BGM/SFX | 前端附件稳定 id,用于参数卡和补素材 |
| `asset_path` | string | PIP/B-roll/CTA/BGM/SFX | 执行层真实路径或上传 URL |
| `asset_type` | `image|video|audio|auto` | PIP/B-roll/CTA | 支持图片/视频统一处理 |
| `bbox` | 0-1 ratio object | subtitle/PIP/POV/UI/CTA | 参考图识别位置和尺寸 |
| `anchor` | enum | PIP/POV/UI/CTA/subtitle | `top_left/top/right/bottom_left/...`,用于响应式布局 |
| `position_ratio` | number 0-1 | subtitle/POV/UI | 垂直位置比例 |
| `width_ratio` / `height_ratio` | number 0-1 | PIP/B-roll/CTA/UI | 根据主视频尺寸自适应 |
| `margin_ratio` | number 0-1 | PIP/UI/CTA | 替代固定 px 边距 |
| `z_index` | integer | PIP/subtitle/UI/CTA | 解决字幕、贴片、CTA 层级冲突 |
| `safe_area` | ratio object | subtitle/PIP/UI | 避开平台 UI、边框、底部按钮区域 |
| `avoid_regions` | timeline bbox array | subtitle/POV/UI | 字幕/贴片自动避让 |
| `caption_windows` | time window array | subtitle | CTA/落地页、B-roll 时段关闭字幕 |
| `timeline` | `{start,end}` seconds | all timeline modules | 截图无法判断时由 default/user 覆盖 |
| `timing_source` | enum | all timeline modules | `default|user|transcript|attachment|manual` |
| `confidence` | number 0-1 | analyzer output | 参数卡展示与人工确认 |
| `evidence` | string[] | analyzer output | 说明模型为什么这么判断 |
| `raw_style` | object | analyzer output | 保留 rgba/font candidates/OCR 等不可执行原始识别 |
| `normalized_params` | object | planner output | 记录 ratio -> engine px/seconds 的换算结果 |

推荐所有视觉模块最终支持:

```json
{
  "items": [
    {
      "asset_ref": "pip_asset_1",
      "asset_path": "/uploads/person.mp4",
      "asset_type": "video",
      "timeline": { "start": 3, "end": 6, "source": "default" },
      "bbox": { "x": 0.0, "y": 0.42, "width": 0.46, "height": 0.56 },
      "anchor": "bottom_left",
      "width_ratio": 0.62,
      "margin_ratio": 0,
      "z_index": 20,
      "processing": { "person_matting": true, "chroma_key": null },
      "style": { "rounded_corners": 0, "shadow": false, "opacity": 1 }
    }
  ]
}
```

compiler 可在迁移期把标准参数转换为旧 config,但长期目标是让 `video_agent` 原生接受这些参数。

### 3.3 关键动作的结构化 schema

#### 3.3.1 字幕 `subtitle`

参考图片需要识别的视觉参数:

```json
{
  "style": "plain|highlight|viral_highlight|word_pop_highlight|drop_highlight|typewriter|outline_shadow|gradient|neon_glow|karaoke|word_by_word|pop_on|glitch_text",
  "text_case": "as_is|uppercase",
  "font_size": 52,
  "font_size_ratio": 0.052,
  "font_family": "Anton, Impact, Arial Black",
  "color": "#FF4FA3",
  "highlight_color": "#FF4FA3",
  "stroke_color": "#000000",
  "stroke_width": 0,
  "bg_box": true,
  "bg_caption_color": "#000000",
  "background_opacity": 1.0,
  "position": "top|center|bottom|three_fifths|four_fifths",
  "position_ratio": 0.28,
  "bbox": { "x": 0.12, "y": 0.18, "width": 0.72, "height": 0.18 },
  "words_per_page": 2,
  "max_lines": 1,
  "caption_windows": [{ "start": 0, "end": null }],
  "avoid_regions": []
}
```

参考图片示例中的黑底粉字应表达为:

```json
{
  "style": "plain",
  "color": "#FF4FA3",
  "bg_box": true,
  "bg_caption_color": "#000000",
  "font_family": "Anton, Impact, Arial Black",
  "stroke_width": 0
}
```

当前 `SubtitleConfig` 已支持大部分字段:`style`, `font_size`, `font_family`, `color`, `highlight_color`, `uppercase`, `stroke_color`, `stroke_width`, `bg_box`, `bg_caption_color`, `position`, `caption_windows`, `avoid_regions`。建议重构/补充:

- 增加 `font_size_ratio` 和 `position_ratio`,由执行层按主视频分辨率转换。
- 增加 `stroke_width_ratio`,描边跟随分辨率缩放。
- 增加 `max_width_ratio` / `line_height_ratio` / `max_lines`,避免靠固定宽度导致参考图一行字幕到主视频变两行或字体被压小。
- 增加 `text_transform:as_is|uppercase|lowercase|title_case`,替代单一 `uppercase` boolean。
- 增加 `highlight_mode:none|word|line|karaoke|drop`,把字体样式和动效拆开。
- 增加 `highlight_motion:{type,amplitude_ratio,duration_ms,easing}`,避免 drop/highlight 跳动幅度写死。
- 增加 `background_opacity`,当前只有 `bg_caption_color`。
- 将 `drop/typewriter/glitch` 这类效果明确拆成 `reveal_effect` / `emphasis_effect`,避免全靠 `style` preset。

#### 3.3.2 画中画 `pip_overlay`

```json
{
  "items": [
    {
      "asset_ref": "pip_asset_1",
      "asset_kind": "video|image",
      "start": 0,
      "end": 6,
      "duration": 6,
      "position": "top_left|top_right|top_center|bottom_left|bottom_right|bottom_center|center",
      "bbox": { "x": 0.02, "y": 0.48, "width": 0.42, "height": 0.46 },
      "width_ratio": 0.62,
      "margin": 0,
      "volume": 0,
      "processing": "none|person_matting|chroma_key",
      "person_matting": true,
      "chroma_key": { "color": "#00FF00", "similarity": 0.3, "blend": 0.1 },
      "rounded_corners": 0,
      "shadow": false
    }
  ]
}
```

当前 `PipOverlayConfig` 只接受 `video_path`,但产品动作入口需要支持「图片画中画」。建议将 `video_path` 标准化为 `asset_path` + `asset_type:image|video`,或新增 `ImagePip` 分支。

参考图片里的画中画至少按下列样式族结构化:

| 样式族 | `mask_mode` | 关键参数 | 当前执行状态 |
|---|---|---|---|
| 真人抠图贴边大画中画 | `person_cutout` | `bbox`, `anchor`, `width_ratio`, `margin_ratio=0`, `person_matting=true`, `avoid_regions` | 可编译为 `person_matting + position + width_ratio` |
| 普通圆角视频小窗 | `rect` | `bbox`, `anchor`, `width_ratio`, `height_ratio`, `corner_radius_ratio`, `shadow` | 可编译位置和宽度;圆角/阴影待执行层原生支持 |
| 上方大窗/羽化边缘 | `feathered_rect` / `large_window` | `bbox`, `anchor=top_center`, `width_ratio`, `height_ratio`, `feather_ratio`, `opacity` | 可编译位置和宽度;羽化待执行层原生支持 |
| 绿幕/蓝幕抠像小窗 | `chroma_key` | `bbox`, `anchor`, `width_ratio`, `chroma_key` | 可编译 `chroma_key`;仍需 bbox 原生支持 |

进一步建议:

- 支持 `bbox` 与 `anchor`,让参考图片中的位置和尺寸可直接迁移。
- 支持 `height_ratio`,避免只按宽度缩放导致人像比例不受控。
- 支持 `z_index`,解决 PIP、字幕、贴纸谁在上层的问题。
- 支持 `mask_mode:rect|person_cutout|feathered_rect|chroma_key|large_window`,统一抠图/绿幕/圆角/羽化图层。
- 支持 `avoid_caption:boolean` 或输出给字幕模块的 `avoid_regions`,让字幕避让成为模块间协议而不是 planner 文案。

#### 3.3.3 B-roll 与镜头替换

B-roll 是叠加/插入视觉素材,shot_replace 是全屏替换主画面。两者都需要时间窗和素材:

```json
{
  "broll_overlay": {
    "items": [{ "asset_ref": "broll_1", "start": 2.5, "end": 4.5, "mode": "full_screen|pip", "fit": "cover|contain", "position": "center", "opacity": 1, "volume": 0 }]
  },
  "shot_replace": {
    "items": [{ "asset_ref": "shot_1", "start": 5.0, "end": 7.2, "keep_main_audio": true }]
  }
}
```

#### 3.3.4 特效与转场

特效支持按秒、关键词、标点、每 N 个词触发:

```json
{
  "effects": [
    {
      "effect": "flash|shake|zoom_punch|zoom|flicker|blur_pulse|vignette_pulse|chroma_glitch|crt_scanline|glitch|film_grain",
      "trigger": { "time_ranges": [{ "start": 1.2, "end": 1.5 }], "words": [], "punctuation": [], "every_n_words": null, "emphasis": false },
      "intensity": 0.6,
      "duration_ms": 420
    }
  ],
  "transitions": [
    {
      "at": 3.2,
      "transition": "flash_black_ii|flash_black|flash_white|push_ii|push|zoom_out|before_after_ii|wipe|dissolve|slide",
      "duration_ms": 420,
      "intensity": 0.75,
      "direction": "left|right|up|down",
      "sfx": "ding|swish_swish|woosh|swish|dagger|slash|null",
      "sfx_volume": 0.75
    }
  ]
}
```

#### 3.3.5 BGM 与音效 `audio_mix`

```json
{
  "bgm": {
    "asset_ref": "bgm_1",
    "name": null,
    "start": 0,
    "end": null,
    "volume": 0.16,
    "fade_in": 0.8,
    "fade_out": 1.0,
    "loop": true,
    "duck_against_original": true
  },
  "sfx": [
    { "asset_ref": "sfx_1", "name": "woosh", "at": 1.2, "volume": 0.55, "duration": 0.5 }
  ],
  "original_volume": 1.0
}
```

注意:内置转场音效优先走 `transitions.sfx`;用户上传的独立音效走 `audio_mix.sfx`.

#### 3.3.6 CTA/落地页与 UI 贴纸

```json
{
  "ui_overlay": {
    "items": [{ "text": "DOWNLOAD NOW", "start": 10, "end": 13, "kind": "badge|card|label|sticker", "position": "bottom", "icon": "cta", "accent_color": "#22C55E", "background_color": "#FFFFFF", "text_color": "#111111" }]
  },
  "cta_overlay": {
    "triggers": [{ "words": ["download"], "time_ranges": [], "asset_ref": "cta_1", "mode": "overlay|replace_after", "asset_type": "auto|image|video", "duration_ms": 1200, "position": "center", "width_ratio": 0.72, "opacity": 1, "enter": "fade|pop|none" }],
    "tail_replace": { "asset_ref": "landing_1", "duration_s": 3.0 }
  }
}
```

CTA 落地页属于需要附件的动作。若参考图片只识别到尾板样式,但没有落地页图片/视频素材,只输出参数和 `missing_inputs`,不得自动执行。

#### 3.3.7 换声/唇形矫正

```json
{
  "voice_replace": {
    "replacements": [{ "source": "NewsBreak", "target": "local all", "case_sensitive": false, "whole_word": true }],
    "reference_audio": null,
    "synthesize": true,
    "splice": true,
    "voice_id": null,
    "stability": 0.45,
    "similarity_boost": 0.85,
    "replacement_gain": 1.0,
    "duck_volume": 0.0,
    "fit_to_window": true,
    "video_timewarp": false
  },
  "lip_sync": {
    "segments": [{ "start": 3.2, "end": 4.1, "source": "replacement" }],
    "person_talking": true,
    "padding_s": 0.45,
    "model": "fal-ai/sync-lipsync/v2/pro",
    "preserve_original_audio": true
  }
}
```

`lip_sync` 必须有明确 talking-head 区间和可用 provider key。缺少条件时只做 `voice_replace` 或提示缺口。

#### 3.3.8 基础剪辑/增强

```json
{
  "trim": { "segments": [{ "start": 0, "end": 8.5 }] },
  "color": { "preset": "none|warm|cool|vivid|bw|cinematic", "brightness": 0, "contrast": 1, "saturation": 1, "gamma": 1 },
  "volume": { "volume": 1, "normalize": false },
  "denoise": { "target": "video|audio|both", "strength": 0.5 },
  "stabilize": { "shakiness": 5, "smoothing": 10, "zoom": 0 },
  "silence_removal": { "max_gap_s": 0.6, "keep_pad_s": 0.15, "trim_edges": true, "language": "en", "whisper_model": "base" },
  "filler_removal": { "fillers": ["um", "uh", "like", "you know", "嗯", "啊"], "padding_ms": 50, "language": "en", "whisper_model": "base" }
}
```

这些动作通常不能从单张参考图完整识别,但可以作为下方动作入口/手动参数/Agent 口语要求的一部分进入同一套结构化计划。

### 3.4 新增模块:Reference Image Parameter Analyzer

新增后端/服务层能力:

```text
reference_image + selected_action_ids + source_video_meta -> style_params.json -> EditStep[]
```

建议位置:

- `lib/studio/reference-image-style.ts`
- 或后续沉到 `engine/src/video_agent/modules/analyze/reference_image_style/`

输入:

```json
{
  "reference_image_url": "/uploads/ref.png",
  "source_video_url": "/uploads/source.mp4",
  "selected_action_ids": ["subtitle", "pov_overlay", "pip_overlay"],
  "prompt": "字幕可以稍微大一点"
}
```

输出:

```json
{
  "summary": "参考图片包含底部白字黑描边绿色高亮字幕、顶部 POV 文案、左下角人像抠图画中画。",
  "selected_action_ids": ["subtitle", "pov_overlay", "pip_overlay"],
  "action_results": [
    {
      "action_id": "subtitle",
      "module": "subtitle",
      "confidence": 0.86,
      "params": {},
      "missing_inputs": [],
      "step": { "module": "subtitle", "config": {} }
    }
  ],
  "style_params": {
    "subtitle": {},
    "pov_overlay": {},
    "pip_overlay": {}
  },
  "capability_map": [
    { "feature": "字幕样式", "module": "subtitle", "support": "full" },
    { "feature": "POV 顶部文案", "module": "pov_overlay", "support": "full" },
    { "feature": "人像抠图画中画", "module": "pip_overlay", "support": "partial" }
  ],
  "missing_inputs": [
    { "field": "pip_overlay.video_path", "reason": "参考图片只能识别布局,还需要用户提供画中画素材" }
  ],
  "steps": []
}
```

### 3.5 识别原则

- 只识别用户勾选的动作入口。
- 未勾选能力即使参考图片里出现,也只在 `ignored_detected_elements` 中提示,不进入 steps。
- 截图不负责识别时间线。需要时间的字段使用安全默认值:
  - POV 默认 `start=0,end=3`
  - PIP 默认 `start=5,end=11`
  - 字幕默认全片,除非 PIP 需要 `avoid_regions`
- 参数优先使用归一化比例,再按源视频尺寸转换为实际像素。
- 参考图片只作为视觉参数依据,不得作为 PIP 素材或源视频素材。

### 3.6 Planner:style params -> edit steps

映射规则:

- `subtitle` -> `subtitle`
- `pov_overlay` -> `pov_overlay`
- `pip_overlay.classification=image_pip|video_pip|person_cutout_pip` -> `pip_overlay`
- `broll_overlay`, `shot_replace`, `effects`, `transitions`, `ui_overlay`, `audio_mix`, `cta_overlay`, `voice_replace`, `trim`, `color`, `volume`, `denoise`, `stabilize`, `silence_removal`, `filler_removal` 均按动作能力注册表声明的 `step_mapping` 生成
- `lip_sync` 在标准 post module 落地前只生成 `params` 和 `missing_inputs` / `migration_note`,不默认混入 pipeline
- 后续新增动作必须通过动作能力注册表声明 `step_mapping`,不要在 Planner 中新增固定组合分支

防错规则:

- 若选择了 `pip_overlay`,但用户未上传 PIP 附件,可以生成参数卡,但确认剪辑前必须提示「请上传画中画素材」。
- 若 `classification=person_cutout_pip`,默认 `person_matting=true`,不要误用 `chroma_key`。
- 只有截图明显是绿幕/蓝幕素材时才给 `chroma_key_hint`,仍需用户确认。
- 字幕如果与 PIP bbox 重叠,生成 `avoid_regions`。
- 如果用户补充口语参数与截图识别冲突,以用户显式要求为准,并在分析卡标注覆盖项。

---

## 4. 模型与视觉分析

候选模型:

| 用途 | 推荐模型 | 原因 |
|---|---|---|
| 参考图片视觉理解 | `qwen3-vl-plus` | 轻量 VL,适合截图布局、字幕、颜色、PIP 区域分析 |
| 高质量结构化 JSON | `gpt-5.4` / `claude-sonnet-4-6` | 适合把视觉结果归一化为稳定 schema |
| 本地字幕样式辅助 | `scripts/analyze_caption_style.py` 可扩展图片模式 | 用图像处理辅助检测字幕 bbox、主色、描边、highlight |

MVP 建议:

1. 读取参考图片尺寸。
2. 调用 VL 模型输出严格 JSON。
3. 可选用本地图像处理补充字幕区域 bbox、颜色采样、描边估计。
4. 归一化 bbox 和字号比例。
5. 按 `selected_action_ids` 过滤结果。
6. 映射为 `EditStep[]`。

---

## 5. API 设计

### 5.0.0 共用类型

reference-image API 使用下面的核心结构:

```ts
type ReferenceImage = {
  kind: 'image';
  url: string;
  label?: string;
  role: 'style_reference';
};

type ReferenceAttachment = {
  id?: string;
  url: string;
  label?: string;
  type: 'video' | 'image' | 'audio';
  role?: 'main' | 'pip' | 'person_cutout' | 'broll' | 'app_ui' | 'cta' | 'bgm' | 'sfx' | 'unknown';
};

type ReferenceActionResult = {
  action_id: string;
  module: string;
  enabled: boolean;
  confidence: number;
  source: {
    reference_image_url: string;
    evidence?: string[];
    bbox?: { x: number; y: number; width: number; height: number };
  };
  params: Record<string, unknown>;
  normalized_params?: Record<string, unknown>;
  missing_inputs: Array<{ field: string; role?: string; reason: string }>;
  unsupported_params?: Record<string, unknown>;
  migration_note?: string;
  step?: { module: string; config: Record<string, unknown> };
  validation?: { ok: boolean; errors?: string[]; schema_version?: string };
};
```

### 5.0.1 Engine dry validation

新增或复用一个校验能力,用于在创建 job 前验证 steps:

`POST /video_agent/validate`

Body:

```json
{ "steps": [{ "module": "subtitle", "config": {} }] }
```

Response:

```json
{
  "ok": true,
  "results": [
    { "module": "subtitle", "ok": true, "normalized_config": {} }
  ]
}
```

Next API 在返回分析卡之前应对所有可执行 step 做 dry validation;失败的 step 降级为 `params + validation.errors`,不允许进入确认剪辑。

### 5.0 获取动作入口注册表

`GET /api/create/edit/reference-image/actions`

Response:

```json
{
  "ok": true,
  "actions": [
    { "id": "subtitle", "label": "加字幕", "module": "subtitle", "requires_reference_image": true },
    { "id": "pov_overlay", "label": "POV", "module": "pov_overlay", "requires_reference_image": true },
    { "id": "pip_overlay", "label": "画中画", "module": "pip_overlay", "required_inputs": ["pip_asset"] }
  ]
}
```

### 5.1 分析参考图片

`POST /api/create/edit/reference-image/analyze`

Body:

```json
{
  "reference_image_url": "/uploads/ref.png",
  "reference": { "kind": "image", "url": "/uploads/ref.png", "role": "style_reference" },
  "source_video_url": "/uploads/source.mp4",
  "selected_action_ids": ["subtitle", "pov_overlay", "pip_overlay", "effects", "audio_mix"],
  "prompt": "字幕稍微更大一点",
  "attachments": [
    { "id": "pip_asset_1", "url": "/uploads/person.mp4", "type": "video", "role": "pip" },
    { "id": "bgm_1", "url": "/uploads/bgm.mp3", "type": "audio", "role": "bgm" }
  ]
}
```

兼容规则:

- MVP 可继续接受 `reference_image_url`,但内部应转换为 `reference:ReferenceImage`。
- API 不接受参考视频;如果用户只有视频参考,需要先在本地或网页中截取关键画面后上传参考图片。
- `prompt` 是可选补充,不得成为必填;没有 prompt 时也必须能根据勾选动作输出结构化参数。

Response:

```json
{
  "ok": true,
  "analysis_id": "refimg_xxx",
  "summary": "...",
  "action_results": [
    {
      "action_id": "subtitle",
      "module": "subtitle",
      "confidence": 0.86,
      "params": {},
      "step": { "module": "subtitle", "config": {} },
      "missing_inputs": []
    }
  ],
  "style_params": {},
  "capability_map": [],
  "missing_inputs": [],
  "ignored_detected_elements": []
}
```

### 5.2 生成剪辑单

`POST /api/create/edit/reference-image/plan`

Body:

```json
{
  "analysis_id": "refimg_xxx",
  "source_video_url": "/uploads/source.mp4",
  "attachments": [
    { "url": "/uploads/person.mp4", "label": "人物画中画", "type": "video", "role": "pip" }
  ]
}
```

Response:

```json
{
  "ok": true,
  "reply": "已按参考图片参数生成剪辑方案",
  "plan": {
    "kind": "edit",
    "steps": []
  }
}
```

### 5.3 MVP 合并路由

也可先用一个路由完成分析和 plan:

`POST /api/create/edit/reference-image`

返回:

```json
{
  "ok": true,
  "reply": "已识别参考图片参数,确认即剪",
  "plan": {
    "kind": "edit",
    "steps": [],
    "reference_image_style": {
      "summary": "...",
      "style_params": {},
      "missing_inputs": []
    }
  }
}
```

---

## 6. 前端改动

### 6.1 StudioApp

新增 state:

```ts
const [editReferenceImage, setEditReferenceImage] = useState<{ url: string; label: string; type: 'image'; uploading?: boolean } | null>(null);
const [selectedReferenceActionIds, setSelectedReferenceActionIds] = useState<Set<string>>(new Set());
```

新增上传入口:

- `data-testid="edit-reference-image-input"`
- `data-testid="edit-reference-image-upload-button"`
- 区域标题: `参考图片`
- 上传按钮文案: `上传参考图片`
- 辅助提示: `请在视频中截图参考帧后上传`
- chip 文案: `参考图片`
- `accept="image/*"`,不接受 video/audio

新增动作入口:

- `data-testid="ref-capability-subtitle"`
- `data-testid="ref-capability-pov"`
- `data-testid="ref-capability-pip"`
- 后续新增动作遵循 `data-testid="ref-capability-${actionId}"`
- 动作列表由前端常量或 `/api/create/edit/reference-image/actions` 返回,不要在识别逻辑里写死固定组合

交互状态:

- 上传参考图后,用户可以不输入任何大白话,只勾选动作并点击「识别参数」。
- `prompt` 输入框降级为「补充要求」,placeholder 应表达为可选,不要暗示必须描述剪辑需求。
- 识别参数卡必须支持「应用到输入框」和「直接生成编辑单」两条路径:
  - 应用到输入框:把结构化参数转成可读 prompt,方便调试。
  - 直接生成编辑单:跳过大白话,把 `ReferenceActionResult[]` 编译为 steps。
- 参数卡上每个字段都显示来源:参考图识别 / 用户补充覆盖 / 默认值 / 附件推断。
- 对 `missing_inputs` 提供就地补素材入口,例如画中画缺素材时按钮文案为「上传画中画素材」。

快捷动作建议替换为:

```ts
['ref_image_params', '🖼️', '参考图片识别', '根据参考图片识别已勾选能力的视觉参数，并应用到主视频']
```

### 6.2 用户提示

- 未上传参考图片:「请先上传参考图片」
- 用户选择视频文件:「请在视频中截图参考帧后上传图片」
- 未勾选能力:「请至少勾选一个要识别的能力」
- 勾选画中画但缺 PIP 附件:「已识别画中画布局,请上传要放入画中画的素材」
- 参考图片不会进入 `attachments`,避免误作为 PIP 素材。

### 6.3 编辑单展示

展示格式:

```text
参考图片参数
字幕: 黑底色块 · 粉字 · 52px · Anton · top · bg #000000
POV: 顶部 · warning icon · 0-4s
画中画: 左下 · 人像抠图 · width_ratio 0.62 · 需上传素材
特效: 1.2s flash · intensity 0.6
BGM: bgm_1 · volume 0.16 · loop
CTA: tail_replace · 3s · 需上传 landing 素材
```

### 6.4 与旧参考视频仿剪入口的关系

- 参考图片参数识别是默认入口,面向用户不知道怎么描述但有截图参考的场景。
- 旧「参考视频仿剪」入口从本 spec 范围移除;前端不再要求上传参考视频,也不在默认后期剪辑入口展示参考视频槽。
- 如果用户只有参考视频,产品引导为「截取一帧最能代表字幕/画中画/贴纸/CTA 的画面后上传」。
- 快捷 chip 改为「参考图片识别」,点击后直接触发 analyze/plan 或提示上传参考图片,不要再只向输入框追加自然语言。
- 后期剪辑首页文案从「说怎么剪」调整为「上传素材/参考图片,勾选能力,也可以补一句怎么剪」。

---

## 7. 验收标准

### AC1: 参考图片入口

- 后期剪辑页存在独立「参考图片」上传入口。
- 上传后显示 `参考图片` chip。
- 参考图片不进入普通附件列表,不会被误用为 PIP/BGM/CTA 素材。

### AC2: 动作入口勾选

- 用户可勾选一个或多个参考图片动作入口。
- MVP 首屏只提供「加字幕」「POV」「画中画」。
- B-roll、特效、转场、BGM/音效、CTA 落地页、换词/换声、唇形矫正等依赖时间线/音频/尾段或转写信息,不进入参考图片动作入口。
- 未勾选动作不进入 steps。
- 未勾选但参考图片中存在的元素只作为 ignored 提示。

### AC3: 单动作参数识别

给定参考图片 + 任一动作入口:

- Analyzer 只输出该动作的 `output_schema` 字段。
- 参数包含 `confidence` 和必要的 bbox/ratio 信息。
- 能映射到现有模块的动作生成对应 step。
- 参数按主视频尺寸比例应用,不是机械复制截图像素。

字幕动作的 MVP 验收:

- 输出 `subtitle` 参数。
- 至少包含 style、position/position_ratio、font_size/font_size_ratio、color、stroke_color、stroke_width、highlight_color。
- 生成 steps 中包含 `subtitle`。
- 对用户给的黑底粉字截图,必须能输出 `bg_box=true`, `bg_caption_color="#000000"`, 粉色 `color`, 字体/字号/位置参数。

### AC4: 多动作任意组合

给定参考图片 + 任意多个动作入口:

- 输出参数必须覆盖所有已勾选动作。
- 不得要求这些动作按固定组合出现。
- 每个动作独立显示置信度、缺失输入和可执行状态。
- 如果多个动作空间重叠,必须执行 `conflict_rules`,例如 PIP 与字幕重叠时为字幕生成 `avoid_regions`。
- 如果某个动作缺少执行素材,仍展示识别参数,但确认剪辑前阻断并提示缺失输入。

POV 动作的 MVP 验收:

- 输出 `pov_overlay` 参数。
- 至少包含 position/bbox、font_size/font_size_ratio、color、stroke、start/end。
- 生成 steps 中包含 `pov_overlay`。

画中画动作的 MVP 验收:

- 输出 `pip_overlay` 参数。
- 至少包含 classification、position/bbox、width_ratio、margin、person_matting/chroma_key_hint。
- 若 classification 为 `person_cutout_pip`,生成参数应使用 `person_matting=true`。
- 若没有可用 PIP 附件,不应启动剪辑,而是提示上传画中画素材。

其他动作的 MVP 验收:

- `effects`:可结构化「第几秒插入某特效」为 `time_ranges + effect + intensity + duration_ms`。
- `transitions`:可结构化「第几秒转场 + 转场类型 + 内置音效」。
- `audio_mix`:可区分 BGM 与独立音效,并输出音量、淡入淡出、loop、原声音量。
- `broll_overlay` / `shot_replace`:可输出素材引用、开始/结束时间、叠加或全屏替换模式。
- `cta_overlay`:可输出 overlay 或 tail_replace,缺落地页素材时必须阻断执行。
- `voice_replace`:可输出词替换、声音合成、duck/增益等参数。
- `lip_sync`:在标准模块未落地前必须显示为待标准化/需 provider,不能生成不可执行 step。

### AC5: 安全与成本

- 权限沿用后期剪辑。
- 参考图片分析有超时和错误展示。
- 默认不调用视频生成模型。
- 禁止把参考图片当源视频或 PIP 素材自动进入成片。

### AC6: 标准化 schema / engine 校验

- `/api/create/edit/reference-image/actions` 返回的 action 列表必须能关联到 `/api/create/edit/modules` 或 engine `/video_agent/modules` 的 live schema。
- 每个 `action_result.step` 在返回给前端前必须通过 `CONFIGS[module].model_validate()` 或 `/video_agent/validate`。
- 不可执行字段必须进入 `unsupported_params` / `migration_note`,不得静默丢失或塞进 engine config。
- 若同一字段连续出现在 `unsupported_params` 或 `migration_note` 中,说明 `video_agent` schema 不满足工程化,必须创建重构任务,不能长期依赖 planner 兼容。
- `cta_overlay` 是对外 canonical name;`cat_overlay` 只能出现在 aliases/compatibility 中。
- `pip_overlay` 新规划输出使用 `asset_path + asset_type`;在执行层未完成迁移前,compiler 可以临时转成旧 `video_path`。
- 字幕、PIP、UI overlay 的尺寸/坐标字段必须包含 ratio 信息,并能根据主视频分辨率动态换算。
- 自动化友好参数至少覆盖 `bbox`, `anchor`, `z_index`, `safe_area`, `avoid_regions`, `timeline`, `timing_source`, `asset_ref`, `asset_path`, `asset_type`。

### AC7: 无大白话依赖

- 用户只上传主视频 + 参考图片 + 勾选「加字幕」时,无需输入 prompt,也能得到字幕参数卡和可执行编辑单。
- 用户只上传主视频 + 参考图片 + 勾选「加字幕 + 画中画」但未上传 PIP 素材时,无需输入 prompt,也能得到参数卡,但确认剪辑被缺素材提示阻断。
- 快捷入口不再仅追加自然语言到输入框;至少「参考图片识别」必须直接触发 analyze/plan。
- 不再提供参考视频高级模式验收;若用户上传视频到参考图片槽,前端必须提示「请在视频中截图参考帧后上传图片」。

### AC8: 自动化验证

- 增加 API 单测/集成测试:mock VL 返回字幕/PIP/CTA JSON,断言 action results、missing inputs、dry validation。
- 增加 Playwright 或等价浏览器测试:上传参考图片、勾选字幕、点击识别参数、确认编辑单出现 `subtitle` step。
- 增加 engine schema parity 测试:action registry 中 `module` 必须存在于 engine `CONFIGS`,除 `lip_sync` 等明确 `status=needs_standard_module` 的动作。
- 增加 schema migration 测试:标准参数能编译成当前旧 config;完成重构后同一 fixture 能被新 config 原生接收。
- 增加 golden screenshots/fixtures:黑底粉字、白字黑描边绿高亮、左下人像 PIP、顶部 POV、CTA 尾板。

---

## 8. 实施计划

### Phase 1: MVP

1. 前端新增「参考图片」上传入口。
2. 前端新增动作入口注册表,从 `/reference-image/actions` 或本地 registry 渲染入口。
3. 新增 `reference-image` API,输入参考图 + 勾选动作 + 附件,输出 `action_results`。
4. 建立标准化 `ReferenceEditAction` 类型,所有 action 都输出 `params/missing_inputs/step/migration_note`。
5. 新增 engine dry validation 或在 Next API 内复用 `CONFIGS[module].model_validate()` 做 step 校验。
6. 新增标准参数 compiler,先把 `asset_path/asset_type/bbox/anchor/z_index/timeline` 编译到当前旧 config。
7. 支持字幕参数识别并映射到 `subtitle` step,重点覆盖黑底粉字、背景色、字体、字号、位置、高亮、drop/typewriter 等参数。
8. 支持 POV、PIP 的结构化参数输出。
9. 对 PIP 缺素材动作,参数卡可显示,确认剪辑前必须阻断并提示上传对应素材。
10. 页面展示参数卡 + 缺失输入 + 编辑单。
11. 用多张参考图片验证单动作和任意组合动作,至少覆盖:
   - 字幕
   - POV
   - 画中画
   - 字幕 + POV
   - 字幕 + 画中画
   - 字幕 + POV + 画中画 + 特效 + BGM

### Phase 2: 质量增强

1. 本地图像处理辅助字幕 bbox、颜色、描边估计。
2. 对不同主视频尺寸做字体/描边/位置/PIP 尺寸比例缩放。
3. 增加参考图片参数缓存,同一参考图片重复使用不重复烧模型。
4. 增加 PIP 分类置信度和误判保护。
5. 增加参数手动微调 UI,直接编辑标准化 schema,而不是编辑自由文本。
6. 将 `pip_overlay` 的 `video_path` 重构为 `asset_path + asset_type`,支持图片画中画。
7. 将字幕 module 原生支持 `font_size_ratio`, `stroke_width_ratio`, `max_width_ratio`, `highlight_motion`, `position_ratio`。
8. 将 PIP/UI/CTA module 原生支持 `bbox`, `anchor`, `z_index`, `safe_area`, `avoid_regions`。
9. 将 `cat_overlay` 目录/类型逐步迁移为 `cta_overlay`,保留 alias 兼容旧 steps。
10. 将字幕 `style` 拆成 `reveal_effect/emphasis_effect/decoration`,减少 preset 爆炸。
11. 将 `lip_sync` 标准化为 post module 或合并进 `voice_replace` pipeline。

### Phase 3: 高级能力

1. 支持多参考图片融合。
2. 支持更多动作入口:贴纸/UI 卡片、CTA 尾板、调色。
3. 从参考图片生成可复用 style preset。
4. 支持多参考图片组合成一个 style preset,仍然不接收参考视频。
