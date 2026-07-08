# video_agent 后期剪辑引擎(独立)— node(remotion) + python + ffmpeg + chromium
FROM node:20-bookworm-slim

# 系统依赖:python / ffmpeg / chromium(remotion 无头渲染)+ CJK 字体
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-venv ffmpeg chromium fonts-noto-cjk fonts-dejavu ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 先装 remotion-composer 依赖(单独层,代码变动不重装)
COPY src/video_agent/remotion-composer/package.json src/video_agent/remotion-composer/package-lock.json* ./src/video_agent/remotion-composer/
RUN cd src/video_agent/remotion-composer && npm install --no-audit --no-fund

# python 依赖
COPY requirements.txt ./
RUN pip3 install --no-cache-dir --break-system-packages -r requirements.txt
RUN python3 -c "from faster_whisper import WhisperModel; WhisperModel('base', device='cpu', compute_type='int8')"

# 全量代码
COPY . .

# remotion 用系统 chromium,不再下载
ENV REMOTION_BROWSER_EXECUTABLE=/usr/bin/chromium \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    PYTHONUNBUFFERED=1 \
    VIDEO_AGENT_TRANSCRIBER=local

EXPOSE 8000
CMD ["python3","-m","uvicorn","service_app:app","--host","0.0.0.0","--port","8000"]
