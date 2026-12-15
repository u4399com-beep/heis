#!/usr/bin/env bash
# 五端口服务巡检自愈 — 被 cron 每 8h 调用, 也可手动执行
# 3000 = Next.js dev server; 3030~3032 = 可选 mini-services; 5000 = libretranslate(translate-service 托管, 不直接拉)
# 3010/3011/3013/3014/3016 = 采集中继与代理 mini-services(缺一不可: aaawz 等
#   relayTransport 规则依赖 fetch-relay:3011; 站点代理依赖 bqg713/qimao/deqixs)
#   —— 沙箱/机器重启后进程全部消失, 本脚本按端口探测自动拉起(bun --hot 后台)
set -u
cd /home/z/my-project

check_port() {
  local port="$1"
  curl -s -o /dev/null -w "%{http_code}" "http://localhost:${port}/" --max-time 6 2>/dev/null || echo "000"
}

check_health() {
  local port="$1"
  curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${port}/health" --max-time 5 2>/dev/null || echo "000"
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

# mini-services 自动拉起(目录名:端口, health 探测失败即拉起; 日志 /tmp/svc-<name>.log)
ensure_service() {
  local dir="$1" port="$2"
  local code
  code=$(check_health "$port")
  if [ "$code" = "200" ]; then
    echo "[ensure-services] $dir ok (:$port)"
    return
  fi
  echo "[ensure-services] $dir down (code=$code), starting…"
  ( cd "/home/z/my-project/mini-services/${dir}" && nohup setsid bun --hot index.ts >> "/tmp/svc-${dir}.log" 2>&1 < /dev/null & )
  sleep 2
  code=$(check_health "$port")
  echo "[ensure-services] $dir after start: code=$code"
}

ensure_service bqg713-proxy 3010
ensure_service fetch-relay 3011
ensure_service qimao-proxy 3013
ensure_service deqixs-proxy 3014
ensure_service translate-service 3016

echo "[ensure-services] done"
