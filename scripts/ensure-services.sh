#!/usr/bin/env bash
# 五端口服务巡检自愈 — 被 cron 每 8h 调用, 也可手动执行
# 3000 = Next.js dev server; 3030~3032 = mini-services; 5000 = libretranslate
set -u
cd /home/z/my-project

check_port() {
  local port="$1"
  curl -s -o /dev/null -w "%{http_code}" "http://localhost:${port}/" --max-time 6 2>/dev/null || echo "000"
}

ensure_dev() {
  local code
  code=$(check_port 3000)
  if [ "$code" = "000" ]; then
    echo "[ensure-services] port 3000 down (code=$code), restarting Next.js dev…"
    pkill -9 -f "next dev" 2>/dev/null || true
    sleep 1
    : > /home/z/my-project/dev.log
    nohup setsid bun run dev >> /home/z/my-project/dev.log 2>&1 < /dev/null &
    # 给 Next.js 10s 启动窗口
    sleep 10
    code=$(check_port 3000)
    echo "[ensure-services] port 3000 after restart: code=$code"
  else
    echo "[ensure-services] port 3000 ok (code=$code)"
  fi
}

# 主入口: 优先保 3000 (dev server)
ensure_dev

# mini-services (按需, 不强制)
for svc in 3030 3031 3032; do
  code=$(check_port "$svc")
  if [ "$code" = "000" ]; then
    echo "[ensure-services] port $svc down (可选服务, 跳过自动拉起)"
  fi
done

echo "[ensure-services] done"
