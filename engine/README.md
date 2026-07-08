# video_agent 后期剪辑引擎 · create.vibix.ai 部署留底

create.vibix.ai 的「✂️ 后期剪辑」tab 在前端出编辑单后,调这个**独立引擎容器**真正出片。
引擎 = `video_agent` 剪辑库 + 一层 slim FastAPI 服务,容器内带 node(remotion)+ ffmpeg + chromium + 本地 whisper。

## 部署架构(EC2 `18.119.240.110` · `~/vibix` · docker compose)

```
vibix-app-1        Next.js 前端(create.vibix.ai)  80→3001
vibix-mongo-1      mongo 4.4(统一库 kv_studio_gen_tasks,剪辑成片 mode=edit)
vibix-video-agent-1  本引擎,内网 http://video-agent:8000
```
app 通过 `VIDEO_AGENT_BASE_URL=http://video-agent:8000` 调引擎(`/video_agent/modules·jobs`)。

## 本目录文件(入库的)

| 文件 | 作用 |
|---|---|
| `service_app.py` | slim FastAPI 服务 — 复刻 `src/api/routes/video_agent.py` 的 `/video_agent/*`,但 S3 直接走 boto3,**不级联算法仓 src.config/video_base** |
| `Dockerfile` | node20 + python + ffmpeg + chromium + remotion npm install + pip(faster-whisper 预下 base 模型) |
| `requirements.txt` | fastapi/uvicorn/pydantic/boto3/fal-client/**faster-whisper**/requests |
| `.gitignore` | 忽略 vendor 的 `src/video_agent/`(见下) |

## ⚠️ vendor 引擎源不入库

`engine/src/video_agent/` 是从 **`apps/newsbreak-ad-engine/src/video_agent`** vendor 来的整份剪辑库(~1.7M,与算法仓同源),为避免重复**不提交**。
**重建/迁移时按此重新 vendor:**

**一条命令(推荐)** —— `vendor.sh` 已脚本化(净身式:先 rm -rf 再 rsync,严格等于真源,删过的模块/旧 .pyc 零残留):

```bash
bash apps/creative-studio/engine/vendor.sh
```

手动等价(参考):

```bash
# 在 monorepo 根
rsync -a --prune-empty-dirs --delete --exclude node_modules --exclude __pycache__ --exclude tests \
  --exclude test_data --exclude projects --exclude .venv \
  apps/newsbreak-ad-engine/src/video_agent/  apps/creative-studio/engine/src/video_agent/
touch apps/creative-studio/engine/src/__init__.py
```

> ⚠️ **单一真源 = 算法仓 ①**。引擎能力(模块/`/plan`/修复)只改 ①(`apps/newsbreak-ad-engine`,submodule),
> 然后 `vendor.sh` 重生 ②。**绝不要手改 `engine/src/video_agent/`**(gitignore 产物,会被 vendor 覆盖)。
> 引擎壳 `service_app.py`(本目录,入库)含 `/plan`(direct-module planner)+ SSRF 守卫,改壳改这里。

## 部署 / 重建 SOP(EC2)

```bash
KEY=~/.ssh/vibix-ec2.pem; H=ubuntu@18.119.240.110; R=/home/ubuntu/vibix
# 1) 本地先 vendor(上面 rsync),再推 engine 整目录到 EC2
rsync -az -e "ssh -i $KEY" apps/creative-studio/engine/  $H:$R/engine/
# 2) EC2 构建 + 起(只动引擎,不影响 app/mongo)
ssh -i $KEY $H 'cd ~/vibix && docker compose build video-agent && docker compose up -d video-agent'
# 3) 验证
ssh -i $KEY $H 'docker exec vibix-video-agent-1 python3 -c "import urllib.request;print(urllib.request.urlopen(\"http://localhost:8000/health\").read())"'
```

## app.env 需要的 key(EC2 `~/vibix/app.env`,不入库)

```
VIDEO_AGENT_BASE_URL=http://video-agent:8000
VIDEO_AGENT_TRANSCRIBER=local      # 本地 faster-whisper,字幕转写零外部依赖/零费用
AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_S3_BUCKET / AWS_DEFAULT_REGION / S3_PUBLIC_BASE  # 成片回传
FAL_KEY=<fal 原生 key id:secret>   # 仅 voice_replace 等用 fal 的模块需要;字幕用本地 whisper 不需要
```

## 关键踩坑(已解决,勿重蹈)

- **转写默认用本地 whisper**(`VIDEO_AGENT_TRANSCRIBER=local`)→ 不依赖 fal 余额。早期用 fal whisper 反复因 **fal 余额耗尽(403 locked)** 挂掉。
- **`sk-` 开头的 key 是云天(icloudsky)的,不是 fal**;云天无转写能力。fal 原生 key 是 `id:secret` 格式。
- Dockerfile 里 `npm install` 的 flag 不能跟在 `(a||b)` 子shell 后(dash 语法错);`faster-whisper` 需额外装 `requests`。
- compose 的 `env_file: app.env` 会**覆盖** Dockerfile 的 ENV → 改转写器要同时改 app.env。
