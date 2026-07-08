#!/usr/bin/env bash
# create.vibix 稳定性金丝雀 — 由 EC2 cron 每 ~15min 跑。
# 打内部 canary 端点(真出一张图+查依赖),失败/超慢则告警。永远比用户先知道挂没挂。
#
# 装(在 EC2):
#   chmod +x /home/ubuntu/vibix/canary-cron.sh
#   ( crontab -l 2>/dev/null | grep -v canary-cron ; echo "*/15 * * * * /home/ubuntu/vibix/canary-cron.sh" ) | crontab -
# 告警:在 app.env 加 ALERT_WEBHOOK=<飞书/Slack incoming webhook>。不加则只写 canary.log。
set -uo pipefail
ENV=/home/ubuntu/vibix/app.env
LOG=/home/ubuntu/vibix/canary.log
SLOW_MS=${CANARY_SLOW_MS:-90000}

SECRET=$(grep "^RECONCILE_SECRET=" "$ENV" | cut -d= -f2-)
HOOK=$(grep "^ALERT_WEBHOOK=" "$ENV" | cut -d= -f2-)
TS=$(date -u +%FT%TZ)

RESP=$(curl -s -m 170 -X POST -H "x-reconcile-secret: $SECRET" http://localhost/api/internal/canary)
OK=$(echo "$RESP" | grep -o '"ok":[a-z]*' | head -1 | cut -d: -f2)
GEN=$(echo "$RESP" | grep -o '"gen_ms":[0-9]*' | head -1 | cut -d: -f2)
echo "[$TS] ok=$OK gen_ms=$GEN $RESP" >> "$LOG"

alert() {
  [ -z "$HOOK" ] && return 0
  local msg="🚨 create.vibix 金丝雀告警 [$TS]: $1"
  if echo "$HOOK" | grep -qiE "feishu|larksuite|lark"; then
    curl -s -m 15 -X POST -H "Content-Type: application/json" \
      -d "{\"msg_type\":\"text\",\"content\":{\"text\":\"$msg\"}}" "$HOOK" >/dev/null
  else
    curl -s -m 15 -X POST -H "Content-Type: application/json" \
      -d "{\"text\":\"$msg\"}" "$HOOK" >/dev/null
  fi
}

if [ "$OK" != "true" ]; then
  if [ -z "$RESP" ]; then
    # curl -m 170 超时/无响应:canary 端点跑太久(通常 icloudsky 出图卡住,gateway 300s>curl 170s)。
    # 以前这里 $ERR 和 $RESP 都空 → 告警文案空白"(full: )"。现在明确报无响应并指向排查处。
    alert "canary 探测无响应(curl >170s 超时) — 疑似 icloudsky 出图卡住/网关抖动;查 mongo kv_studio_canary 最新记录 + video-agent 日志"
  else
    ERR=$(echo "$RESP" | grep -o '"error":"[^"]*"' | head -1)
    alert "出片失败/依赖异常 — ${ERR:-未捕获 error 字段} (full: ${RESP:0:300})"
  fi
elif [ -n "$GEN" ] && [ "$GEN" -gt "$SLOW_MS" ] 2>/dev/null; then
  alert "出片正常但很慢: gen_ms=$GEN (>$SLOW_MS) — 可能 icloudsky 拥塞"
fi
