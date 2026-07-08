// lib/studio/clone-fixture.ts — Phase A mock 数据：「本地警报」示例克隆 run。
//
// 形状 = CloneRun（UI view-model）。Phase B 把 loadCloneRun() 换成：
//   fetch('/api/create/clone/run?id=...') → 跑 skill → 读 gen_plan.json + character_bible.json
//   → adapter 映射成 CloneRun。前端其余代码零改动。

import type { CloneRun } from './clone-types';

export const FIXTURE_RUN: CloneRun = {
  title: '克隆 · 本地警报爆款',
  source: { platform: 'TikTok', author: '@creator', title: 'The one local app nobody tells you about…', durSec: 14.2, width: 1080, height: 1920 },
  origBeats: [
    { beat: 'HOOK', dur: 3.6 },
    { beat: 'BRIDGE', dur: 3.0 },
    { beat: 'PROOF', dur: 5.0 },
    { beat: 'CTA', dur: 2.6 },
  ],
  units: [
    {
      id: 'A', unitId: 1, beat: 'HOOK', shotIds: [1, 2], shotsLabel: '①悬念开场 + ②痛点抛出',
      dur: 4.8, odur: 3.6, lock: 'MWS手持·微推近 · 情绪紧张 · 硬切',
      scene: '手机 NewsBreak 信息流特写,拇指快滑,本地警情卡片弹出 — 换成我的 app feed',
      negative: '画面文字/字幕/手机 UI 乱码/多余手指/脸部扭曲/低清',
      vo: '大多数本地人不知道,这免费 app 能提前 20 分钟收到警报,真的能救命。',
      charIds: ['女1'], ovrScene: false, ovrVo: false,
    },
    {
      id: 'B', unitId: 2, beat: 'BRIDGE', shotIds: [3], shotsLabel: '③转折引入',
      dur: 3.0, odur: 3.0, lock: '手机插入镜·稳',
      scene: '女子把手机递给男子看,男子凑近,屏幕上弹出本地警报卡片',
      negative: '画面文字/字幕/手机 UI 乱码/多余手指/脸部扭曲/低清',
      vo: '我邻居上周就靠它躲过一场事故。',
      charIds: ['女1', '男2'], ovrScene: false, ovrVo: false,
    },
    {
      id: 'C', unitId: 3, beat: 'PROOF', shotIds: [4], shotsLabel: '④证据展示',
      dur: 5.2, odur: 5.0, lock: '数据弹窗·MWS',
      scene: '数据弹窗:本地警报推送时间线,红点逐条点亮',
      negative: '画面文字/字幕/手机 UI 乱码/多余手指/脸部扭曲/低清',
      vo: '它直接接入本地警情和天气源,比电视台还快。',
      charIds: ['女1'], ovrScene: false, ovrVo: false,
    },
    {
      id: 'D', unitId: 4, beat: 'CTA', shotIds: [5], shotsLabel: '⑤下载钩子',
      dur: 2.6, odur: 2.6, lock: '男声·免费无注册·定格',
      scene: 'app 图标 + 下载箭头,角标「免费·无需注册」',
      negative: '画面文字乱码/多余手指/脸部扭曲/低清',
      vo: '免费,搜 NewsBreak。',
      charIds: ['女1'], ovrScene: false, ovrVo: false,
    },
  ],
  chars: [
    { id: '女1', label: '女1 · 主角', emoji: '🧑', rep: 'avatar', lock: true, desc: '25-30 岁亚裔女性,黑色齐肩发,休闲家居服,自然光,真实纪录感', faceLabel: '我的 avatar·Tao' },
    { id: '男2', label: '男2 · 配角', emoji: '👤', rep: 'ai', lock: false, desc: '30 岁亚裔男性,短发,深色 T 恤,居家环境' },
  ],
};

/**
 * 载入一次**真**克隆 run:拉 GET /api/create/clone/run?video= 取 skill 三件套经 adapter 的 CloneRun。
 * 动真格:无 video / 无真 bundle / 请求失败 → 返回 **null**(绝不回退 fixture/mock);调用方据此显示
 * 空态或诚实错误。FIXTURE_RUN 仅留作单测数据,不再进运行时。
 */
export async function loadCloneRun(video?: string): Promise<CloneRun | null> {
  if (!video) return null;
  try {
    const r = await fetch(`/api/create/clone/run?video=${encodeURIComponent(video)}`);
    const j = await r.json().catch(() => null);
    if (r.ok && j?.ok && j.run) return j.run as CloneRun;
  } catch { /* 网络异常 → null */ }
  return null;
}
