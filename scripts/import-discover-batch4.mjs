#!/usr/bin/env node
// 第四批交付 18 条真实 NewsBreak 新闻类爆款 → kv_studio_discover(source=winner)
// 文件名编码:{google|meta}_CPI{cpi}_spend{spend}_{题材}_video.mp4
//
// 用法(在有 mongo + 容器可见 media-root 的机器上跑,如 EC2):
//   MONGODB_URI=... MONGODB_DB=studio \
//   node import-discover-batch4.mjs --dir ./batch4 --media-root /build/media --app newsbreak
//
// 做两件事:① 把 mp4 拷到 <media-root>/discover/(让 video_ref 过 resolveSafeVideo)
//          ② 解析指标 upsert 进 kv_studio_discover(按 video_ref 去重)
// video_ref 存容器可见绝对路径 → 前端「拆这条」走 ingest({path}) 无缝进拆解。

import mongodb from 'mongodb';               // mongodb@3 是 CommonJS,走默认导入解构
const { MongoClient } = mongodb;
import { readdir, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const SRC_DIR = arg('dir', '.');
const MEDIA_ROOT = arg('media-root', process.env.CLONE_MEDIA_ROOTS?.split(',')[0]?.trim() || '/tmp');
const APP = arg('app', 'newsbreak');
const URI = process.env.PG_SECRETS_MONGO_URI || process.env.MONGODB_URI;
const DB = process.env.MONGODB_DB || 'studio';
const COLL = 'kv_studio_discover';           // kv_ 前缀铁律
const RE = /^(google|meta)_CPI([\d.]+)_spend(\d+)_(.+?)_video\.mp4$/;

if (!URI) { console.error('缺 PG_SECRETS_MONGO_URI'); process.exit(1); }
if (!COLL.startsWith('kv_')) { console.error('SAFETY: 集合名必须 kv_ 前缀'); process.exit(1); }

const isSweetSpot = (cpi, spend) => cpi != null && spend != null && cpi <= 5 && spend >= 20000;

async function main() {
  const destDir = path.join(MEDIA_ROOT, 'discover');
  await mkdir(destDir, { recursive: true });

  const files = (await readdir(SRC_DIR)).filter((f) => RE.test(f));
  if (!files.length) { console.error(`${SRC_DIR} 下没有匹配的 *_video.mp4`); process.exit(1); }

  const client = new MongoClient(URI, { useUnifiedTopology: true });
  await client.connect();
  const coll = client.db(DB).collection(COLL);
  await coll.createIndex({ source: 1, app: 1, topic: 1 }).catch(() => {});
  await coll.createIndex({ video_ref: 1 }, { unique: true }).catch(() => {});

  let ok = 0;
  for (const f of files) {
    const m = f.match(RE);
    const [, platform, cpiStr, spendStr, topic] = m;
    const cpi = parseFloat(cpiStr), spend = parseInt(spendStr, 10);
    const destPath = path.join(destDir, f);
    const srcPath = path.join(SRC_DIR, f);
    if (path.resolve(srcPath) !== path.resolve(destPath)) {
      await copyFile(srcPath, destPath);               // 拷进容器可见 media-root(已在则跳过)
    }
    const now = new Date();
    await coll.updateOne(
      { video_ref: destPath },
      {
        $set: {
          video_ref: destPath, source: 'winner', app: APP, topic, platform,
          cpi, spend, hot_signal: isSweetSpot(cpi, spend),
          title: `${topic} · CPI$${cpi}`, updated_at: now,
        },
        $setOnInsert: { discovered_at: now },
      },
      { upsert: true },
    );
    ok++;
    console.log(`✓ ${topic.padEnd(6)} CPI${cpi} $${(spend / 1000).toFixed(0)}k ${platform}${isSweetSpot(cpi, spend) ? ' 🍬' : ''}`);
  }

  const total = await coll.countDocuments({ source: 'winner', app: APP });
  console.log(`\n✅ 导入 ${ok} 条 → ${DB}.${COLL}(该 app winner 共 ${total} 条)`);
  await client.close();
}
main().catch((e) => { console.error('导入失败:', e); process.exit(1); });
