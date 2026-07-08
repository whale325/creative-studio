#!/usr/bin/env node
// 通用爆款导入 → kv_studio_discover。递归找 *.mp4:
//   · 文件名匹配 {google|meta}_CPI{cpi}_spend{spend}_{题材}_video.mp4 → source=winner(带 CPI/spend)
//   · 其余(如 Groupon)→ source=<--source 默认 mylib> + --tag 来源标签 + --topic 题材
//
// 用法(EC2 容器内跑):
//   node import-discover-videos.mjs --dir /build/media/discover-in --media-root /build/media \
//        --app newsbreak --source mylib --tag "Groupon收藏" --topic 本地优惠
// video 已在 media-root 下则不重拷(幂等);video_ref 存容器可见绝对路径。

import mongodb from 'mongodb';
const { MongoClient } = mongodb;
import { readdir, mkdir, copyFile, stat } from 'node:fs/promises';
import path from 'node:path';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const SRC = arg('dir', '.');
const MEDIA_ROOT = arg('media-root', process.env.CLONE_MEDIA_ROOTS?.split(',')[0]?.trim() || '/tmp');
const APP = arg('app', 'newsbreak');
const SOURCE = arg('source', 'mylib');       // 非 CPI 文件归到哪个源
const TAG = arg('tag', '收藏');               // mylib 来源标签
const TOPIC = arg('topic', '');              // 非 CPI 文件的题材(空=用文件名)
const URI = process.env.PG_SECRETS_MONGO_URI || process.env.MONGODB_URI;
const DB = process.env.MONGODB_DB || 'studio';
const COLL = 'kv_studio_discover';
const CPI_RE = /^(google|meta)_CPI([\d.]+)_spend(\d+)_(.+?)_video\.mp4$/;

if (!URI) { console.error('缺 PG_SECRETS_MONGO_URI'); process.exit(1); }
if (!COLL.startsWith('kv_')) { console.error('SAFETY: kv_ 前缀'); process.exit(1); }
const isSweet = (c, s) => c != null && s != null && c <= 5 && s >= 20000;

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else if (/\.mp4$/i.test(e.name)) out.push(p);
  }
  return out;
}

async function main() {
  const destDir = path.join(MEDIA_ROOT, 'discover');
  await mkdir(destDir, { recursive: true });
  const files = await walk(SRC);
  if (!files.length) { console.error(`${SRC} 下无 mp4`); process.exit(1); }

  const client = new MongoClient(URI, { useUnifiedTopology: true });
  await client.connect();
  const coll = client.db(DB).collection(COLL);
  await coll.createIndex({ source: 1, app: 1, topic: 1 }).catch(() => {});
  await coll.createIndex({ video_ref: 1 }, { unique: true }).catch(() => {});

  let win = 0, lib = 0;
  for (const src of files) {
    const base = path.basename(src);
    const dest = path.join(destDir, base);
    if (path.resolve(src) !== path.resolve(dest)) await copyFile(src, dest);
    const now = new Date();
    const m = base.match(CPI_RE);
    let doc;
    if (m) {
      const [, platform, c, s, topic] = m;
      const cpi = parseFloat(c), spend = parseInt(s, 10);
      doc = { source: 'winner', app: APP, topic, platform, cpi, spend, hot_signal: isSweet(cpi, spend), title: `${topic} · CPI$${cpi}` };
      win++;
    } else {
      doc = { source: SOURCE, app: APP, topic: TOPIC || base.replace(/\.mp4$/i, ''), saved_tag: TAG, title: base.replace(/\.mp4$/i, '') };
      lib++;
    }
    await coll.updateOne(
      { video_ref: dest },
      { $set: { video_ref: dest, ...doc, updated_at: now }, $setOnInsert: { discovered_at: now } },
      { upsert: true },
    );
    console.log(`✓ [${m ? 'winner' : SOURCE}] ${base}`);
  }
  const total = await coll.countDocuments({ app: APP });
  console.log(`\n✅ winner ${win} · ${SOURCE} ${lib} → ${DB}.${COLL}(该 app 共 ${total} 条)`);
  await client.close();
}
main().catch((e) => { console.error('失败:', e); process.exit(1); });
