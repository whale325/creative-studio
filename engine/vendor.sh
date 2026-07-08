#!/usr/bin/env bash
# 从算法仓真源 ①(apps/newsbreak-ad-engine/src/video_agent) 重新 vendor 到本部署副本 ②
# (engine/src/video_agent,gitignore 的构建产物)。部署/重建前必跑——单一真源,杜绝漂移。
# 策略:先净身(rm -rf)再全量 rsync → ② 严格等于 ①,无任何孤儿(删过的模块/旧 .pyc 不残留)。
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
SRC="$ROOT/apps/newsbreak-ad-engine/src/video_agent/"
DST="$HERE/src/video_agent/"
[ -d "$SRC" ] || { echo "真源不存在: $SRC (submodule 没 init?)"; exit 1; }
rm -rf "$DST"
mkdir -p "$DST"
rsync -a --prune-empty-dirs \
  --exclude node_modules --exclude __pycache__ --exclude '*.pyc' \
  --exclude test_data --exclude projects --exclude .venv \
  --exclude tests --exclude .pytest_cache --exclude mcp_server.py \
  "$SRC" "$DST"
touch "$HERE/src/__init__.py"
echo "✓ vendored (clean): $SRC → $DST"
