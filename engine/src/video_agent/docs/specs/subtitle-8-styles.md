# Spec: 字幕模块 8 种字幕样式

**版本**: 0.0.1
**日期**: 2026-06-03
**模块**: `modules/post/subtitle`（video_agent 后期剪辑平台的字幕模块）
**渲染后端**: 纯 Remotion（React + 无头 Chromium）

> 说明：本 spec 为已实现功能（commit `4865ece`）的正式设计文档，用于 x-dev-team 正式验收。需求与设计在前序对话中已确认。

## 1. 背景与目标

字幕模块负责把"原片 + 逐词时间戳"渲染为带烧录字幕的视频。本 spec 覆盖其 **8 种字幕样式**。选纯 Remotion 而非 libass，是因为 `gradient`（渐变文字填充）与 `neon_glow`（霓虹发光）是 libass 的能力天花板，只有 Web 渲染能干净实现。

## 2. 功能需求（8 种样式）

| # | 样式名 | 行为定义 |
|---|--------|---------|
| 1 | `karaoke` | 当前词逐字（从左到右）双色填充，已唱过的词高亮色、未唱的基础色 |
| 2 | `word_by_word` | 词逐个出现并保留，未到时间的词不显示（占位以稳定布局） |
| 3 | `highlight` | 整行常驻，当前词变高亮色，已过词基础色、未来词半透明 |
| 4 | `typewriter` | 当前词按字符逐个揭示，带闪烁光标；后续词隐藏 |
| 5 | `outline_shadow` | 描边（黑色 stroke）+ 阴影，整行常驻无强调 |
| 6 | `pop_on` | 词逐个出现，当前词 spring 缩放弹出（1.0→1.5） |
| 7 | `gradient` | 文字渐变填充（高亮色→基础色），当前词更亮 |
| 8 | `neon_glow` | 霓虹发光（多层 text-shadow 辉光），当前词辉光更强 |

## 3. 架构设计（正交三轴）

8 个样式**不是** 8 段拷贝代码，而是三条正交轴的组合（`remotion-composer/src/caption/presets.ts`）：

- **Reveal（出现）**: `all_at_once` / `word_by_word` / `typewriter` / `karaoke_fill`
- **Emphasis（强调）**: `none` / `highlight` / `pop`
- **Decoration（装饰）**: `solid` / `outline_shadow` / `gradient` / `neon_glow`

一个参数化渲染器 `CaptionOverlay.tsx` 覆盖任意 (reveal × emphasis × decoration) 组合。新增第 9 种样式 = presets.ts 一行 + Python config 一行，**不改渲染器**。

## 4. 双注册表契约

- Python 侧 `modules/post/subtitle/config.py::SUPPORTED_STYLES`（对外预设名）
- TS 侧 `presets.ts::STYLE_PRESETS`（渲染策略）
- 两者用**同一样式名**做 key，必须严格对齐（有一致性测试守护，防漂移）。

## 5. 数据流

`原片(source_video)` → `core.transcript`（faster-whisper 逐词时间戳）→ `props.py`（words+样式配置→Remotion props JSON）→ `render.py`（npx remotion render）→ `burned_video` 产物。

## 6. 非目标（本 spec 范围外）

- 中文 CJK 逐字字幕的充分验证（英文管线已验，CJK 留待后续）
- CLI 暴露 `--font-size/--color/--position`（当前用 SubtitleConfig 默认值）
- 8 预设之外的任意三轴自由组合对外 API
- **karaoke_fill 不与 gradient/neon_glow 组合**：`paintFor()` 中 karaoke_fill 在 decoration switch 前短路，仅支持 solid/outline_shadow 装饰。8 预设未触发此例外（karaoke 用 outline_shadow），属有意取舍。

## 7. 约束

- 模块必须实现 `ModuleBase` 契约（requires=["source_video"]，produces=["burned_video"]）
- Whisper / Remotion 为可注入依赖（便于单测）
- 产物尺寸/帧率/时长必须贴合源片（ffprobe 驱动）
