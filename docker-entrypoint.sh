#!/bin/sh
# ============================================================
# 小说管理系统 — 容器入口脚本 (POSIX sh)
# 职责: 1) 准备数据目录(与 volume 挂载点一致, 重复执行安全)
#       2) 幂等初始化 SQLite: prisma db push (schema hash 匹配则跳过, 19-B)
#       3) 同容器启动 5 个本地采集代理(ss-a 共置, 规则写死 127.0.0.1:<port>)
#       4) 后台拉起自动填充引导(AUTO_FILL=1 时; db/.autofill-done 标记已存在则跳过,
#          AUTO_FILL_FORCE=1 强制重跑, 19-B)
#       5) 前台启动 standalone server (exec 替换进程; tini 在 Dockerfile ENTRYPOINT
#          作 PID 1 负责收 SIGTERM/SIGINT 后转发给所有子进程, 19-B)
# ============================================================
set -e

cd /app

# ---------- 路径变量(可经 env 覆盖, 19-B) ----------
# DB_DIR: SQLite 库文件目录(与 docker-compose.yml volume 一致); DATABASE_URL 默认指向此目录
# DATA_DIR: 封面/正文/下载产物根目录
# COVERS_DIR/NOVELS_DIR/DOWNLOADS_DIR: DATA_DIR 下的子目录(可独立覆盖)
# LOG_DIR: 代理/引导脚本本地日志目录
DB_DIR=${DB_DIR:-/app/db}
DATA_DIR=${DATA_DIR:-/app/data}
COVERS_DIR=${COVERS_DIR:-$DATA_DIR/covers}
NOVELS_DIR=${NOVELS_DIR:-$DATA_DIR/novels}
DOWNLOADS_DIR=${DOWNLOADS_DIR:-$DATA_DIR/downloads}
LOG_DIR=${LOG_DIR:-/app/logs}

# 1) 数据目录: db 为 SQLite 库文件; data/{covers,novels,downloads} 为采集产物;
#    logs 为代理/引导脚本的本地日志目录
#    (应用运行时也会按需创建, 这里提前建好保证 volume 挂载属主一致)
mkdir -p "$DB_DIR" "$COVERS_DIR" "$NOVELS_DIR" "$DOWNLOADS_DIR" "$LOG_DIR"

# 2) 数据库结构同步 — 幂等 + schema hash 短路(19-B):
#    - 首次启动: db/custom.db 不存在 → 自动创建并建全部表 → 写 .schema-hash
#    - schema 未变(hash 匹配): 跳过 prisma db push, 节省 2-5s 启动延迟
#    - schema 变更(hash 不匹配): 重新 push, 更新 .schema-hash
#    注意: 不使用 --accept-data-loss —— 若升级后 schema 变更需要删数据,
#    prisma 会报错退出, 这里选择"保留数据继续启动"并在日志中给出中文指引,
#    绝不静默销毁用户数据 (强制重整方法见 DEPLOY.md『数据库结构变更』)
SCHEMA_HASH_FILE="$DB_DIR/.schema-hash"
SCHEMA_HASH=""
if [ -f "prisma/schema.prisma" ]; then
  # 优先用 md5sum / sha256sum(slim 镜像通常含 coreutils); 不可用时回退 node crypto
  if command -v md5sum >/dev/null 2>&1; then
    SCHEMA_HASH=$(md5sum prisma/schema.prisma | awk '{print $1}')
  elif command -v sha256sum >/dev/null 2>&1; then
    SCHEMA_HASH=$(sha256sum prisma/schema.prisma | awk '{print $1}')
  else
    SCHEMA_HASH=$(node -e 'const c=require("fs");const h=c.createHash("md5");h.update(c.readFileSync("prisma/schema.prisma"));process.stdout.write(h.digest("hex"))' 2>/dev/null || echo "")
  fi
fi

SCHEMA_CHANGED=1
if [ -n "$SCHEMA_HASH" ] && [ -f "$SCHEMA_HASH_FILE" ]; then
  OLD_HASH=$(cat "$SCHEMA_HASH_FILE" 2>/dev/null || echo "")
  if [ "$OLD_HASH" = "$SCHEMA_HASH" ]; then
    SCHEMA_CHANGED=0
  fi
fi

if [ "$SCHEMA_CHANGED" = "0" ]; then
  echo "[初始化] 数据库结构未变 (schema hash 匹配), 跳过 prisma db push"
  echo "[初始化] 数据库就绪: ${DATABASE_URL:-file:$DB_DIR/custom.db}"
else
  echo "[初始化] 同步数据库结构 (prisma db push, 幂等)..."
  if node node_modules/prisma/build/index.js db push --schema prisma/schema.prisma --skip-generate; then
    echo "[初始化] 数据库就绪: ${DATABASE_URL:-file:$DB_DIR/custom.db}"
    # 写入新 hash (失败不阻断主流程, 下次重启会再 push 一次)
    if [ -n "$SCHEMA_HASH" ]; then
      echo "$SCHEMA_HASH" > "$SCHEMA_HASH_FILE" 2>/dev/null || true
    fi
  else
    echo ""
    echo "[警告] 数据库结构同步失败 —— 通常是镜像升级后数据结构变更、且变更会波及旧数据。"
    echo "[警告] 已保留现有数据库并继续启动服务; 若页面报错, 请按以下顺序处理:"
    echo "[警告]   1) 先备份: 停服后整体拷贝宿主机 $DB_DIR 目录"
    echo "[警告]   2) 再参见 DEPLOY.md『常见问题 → 数据库结构变更』"
    echo ""
  fi
fi

# 2.5) 默认种子数据(开箱即用): 空库时写入默认站点(jiuxiao主题) + blqiuge规则 + 演示书籍 + 采集任务
#      幂等: seed.ts 内部按 siteCount/ruleCount/bookCount/taskCount 守卫, 已有数据时跳过
SEED_MARKER="$DB_DIR/.seed-done"
if [ ! -f "$SEED_MARKER" ]; then
  echo "[种子] 首次启动, 写入默认演示数据..."
  if bun run scripts/seed.ts 2>/dev/null || node scripts/seed.js 2>/dev/null; then
    touch "$SEED_MARKER"
    echo "[种子] 完成: 默认站点 + 规则 + 演示书籍 + 采集任务"
  else
    echo "[种子] [警告] 种子脚本执行失败, 不影响主服务启动"
  fi
else
  echo "[种子] 已执行过(db/.seed-done), 跳过"
fi

# 3) 同容器共置采集代理(ss-a):
#    规则 config 内写死 127.0.0.1:<port>(笔趣阁3010 token签发/七猫3013 双签+AES/
#    得奇3014 三参数签名/新键盘3015 var c 解密), 与开发模式同 localhost 语义, 引擎降级链兜底;
#    fetch-relay(3011) 为引擎 bun TLS 指纹中继出路。
#    scrapling-bridge(3012) 是 Python 可选增强, 不在默认镜像(见 DEPLOY.md 第五节)。
#    translate-service(3016) 为本地翻译服务(OPUS-MT, 英文翻译用), 可选启动(ENABLE_TRANSLATE=1)。
#    每个代理: 后台启动(日志进 $LOG_DIR) → 最多等 20s 端口就绪;
#    失败仅 [警告] 不中断 —— 代理挂了绝不能挡主服务启动。
#    ★ 端口必须逐个显式覆盖: 代理源码读 env.PORT, 继承全局 PORT=3000 会撞主服务。
mkdir -p "$LOG_DIR"

port_ready() { # port_ready <port> — node 探测 TCP 端口(镜像内必有 node, 不依赖 curl/wget)
  node -e 'const s=require("net").connect({port:+process.argv[1],host:"127.0.0.1"},()=>{s.end();process.exit(0)});s.on("error",()=>process.exit(1));setTimeout(()=>process.exit(1),1500)' "$1" 2>/dev/null
}

wait_port() { # wait_port <port> <max_seconds>
  _wp_port=$1; _wp_max=$2; _wp_i=0
  while [ "$_wp_i" -lt "$_wp_max" ]; do
    if port_ready "$_wp_port"; then return 0; fi
    _wp_i=$((_wp_i + 1))
    sleep 1
  done
  return 1
}

start_proxy() { # start_proxy <名称> <目录> <端口>
  _sp_name=$1; _sp_dir=$2; _sp_port=$3
  if ! command -v bun >/dev/null 2>&1; then
    echo "[代理] [警告] 容器内缺少 bun, 跳过 ${_sp_name} —— 相关规则将走引擎降级链"
    return 0
  fi
  if port_ready "$_sp_port"; then
    echo "[代理] ${_sp_name} 端口 ${_sp_port} 已在监听, 跳过启动"
    return 0
  fi
  echo "[代理] 启动 ${_sp_name} (端口 ${_sp_port})..."
  (cd "/app/mini-services/${_sp_dir}" && PORT="${_sp_port}" bun run start >> "${LOG_DIR}/${_sp_name}.log" 2>&1 &)
  if wait_port "$_sp_port" 20; then
    echo "[代理] ${_sp_name} 就绪: http://127.0.0.1:${_sp_port} (日志: ${LOG_DIR}/${_sp_name}.log)"
  else
    echo "[代理] [警告] ${_sp_name} 20 秒内未就绪, 不影响主服务继续启动 (日志: ${LOG_DIR}/${_sp_name}.log)"
  fi
}

start_proxy bqg713-proxy bqg713-proxy 3010
start_proxy fetch-relay  fetch-relay  3011
start_proxy qimao-proxy  qimao-proxy  3013
start_proxy deqixs-proxy deqixs-proxy 3014
start_proxy xjp-proxy    xjp-proxy    3015

# translate-service(3016) 可选: 仅 ENABLE_TRANSLATE=1 时启动(OPUS-MT 模型 ~50MB 首次下载)
if [ "${ENABLE_TRANSLATE:-0}" = "1" ]; then
  start_proxy translate-service translate-service 3016
else
  echo "[代理] translate-service 未启用 (ENABLE_TRANSLATE≠1); 繁体即时转换不受影响, 英文翻译需启用"
fi

# 4) 自动填充引导(ss-a + 19-B 一次性 marker):
#    后台拉起, 脚本自身轮询等 server 健康(最多 180s)后经管理 API 幂等导入规则/建
#    「自动填充·」任务/按状态机续跑 —— 绝不清空已有数据。
#    门控: AUTO_FILL=1 才执行(compose 默认开启; 置 0 或不设则脚本自退, 裸 docker run 不受影响);
#    AUTO_FILL_RULES 可逗号分隔挑选站点(默认 fanqie,qimao,deqixs,80ge,jhssd,ttkan,bqg713)。
#    一次性 marker: db/.autofill-done 存在则跳过(防止用户删了种子规则后重启又被自动导回);
#    AUTO_FILL_FORCE=1 强制重跑(删除 marker 后再走, 成功后重建 marker)。
#    日志直达 docker logs(带 [自动填充] 前缀)。
# 4.5) 后台访问鉴权·机器密钥预播种:
#    src/lib/auth.ts 开启后台鉴权后, 管理 API 需会话 cookie 或 x-admin-key 机器密钥头。
#    这里在启动 server/autofill 之前用 docker/admin-key.mjs 直读 DB 取得(或惰性创建)
#    Setting.admin_machine_key, export 给 autofill 子进程(它经 x-admin-key 免登录导入
#    种子规则/建任务); server 端惰性读取同一 Setting 行, 两侧必然一致。播种失败不阻塞
#    启动(仅自动填充会在日志中给出 401 提示)。
if [ -f /app/docker/admin-key.mjs ]; then
  ADMIN_MACHINE_KEY=$(node /app/docker/admin-key.mjs 2>/dev/null || true)
  if [ -n "$ADMIN_MACHINE_KEY" ]; then
    export ADMIN_MACHINE_KEY
    echo "[鉴权] 机器密钥已就绪 (x-admin-key 豁免通道供自动填充/install.sh 使用)"
  else
    echo "[鉴权] [警告] 机器密钥预播种失败 —— 自动填充将被后台鉴权 401 拒绝(服务本身不受影响)"
  fi
fi
AUTOFILL_MARKER="$DB_DIR/.autofill-done"
if [ -f /app/docker/autofill.mjs ]; then
  if [ "${AUTO_FILL_FORCE:-0}" = "1" ]; then
    rm -f "$AUTOFILL_MARKER" 2>/dev/null || true
    echo "[自动填充] AUTO_FILL_FORCE=1, 强制重新自动填充 (marker 已删)"
  fi
  if [ "${AUTO_FILL:-0}" != "1" ]; then
    # AUTO_FILL 未开启, 直接调用 autofill.mjs(它内部会自退); 不检查/不创建 marker
    echo "[自动填充] 引导脚本已就位 (AUTO_FILL=${AUTO_FILL:-未设置}, AUTO_FILL_RULES=${AUTO_FILL_RULES:-默认清单})"
    node /app/docker/autofill.mjs &
  elif [ -f "$AUTOFILL_MARKER" ]; then
    # AUTO_FILL=1 且 marker 存在 → 跳过(防止重启重新导入被用户手动删除的种子规则)
    echo "[自动填充] 自动填充已跳过 ($AUTOFILL_MARKER 标记存在, AUTO_FILL_FORCE=1 可强制)"
  else
    # AUTO_FILL=1 且 marker 不存在 → 运行 autofill, 成功后写 marker(用 subshell 包裹 wait+touch)
    echo "[自动填充] 引导脚本已就位 (AUTO_FILL=${AUTO_FILL:-未设置}, AUTO_FILL_RULES=${AUTO_FILL_RULES:-默认清单})"
    ( node /app/docker/autofill.mjs && touch "$AUTOFILL_MARKER" ) &
  fi
else
  echo "[自动填充] [警告] 镜像内缺少 docker/autofill.mjs, 跳过自动填充"
fi

# 5) 启动服务 (exec 让 server 取代当前 shell; tini 在 Dockerfile ENTRYPOINT 已作 PID 1,
#    负责 SIGTERM/SIGINT 信号转发给所有子进程包括 node + 5 个代理 + autofill 引导;
#    docker stop 给 10s 优雅退出窗口, 期间 node/代理可清理资源, 之后再 SIGKILL)
echo "[启动] 监听 http://0.0.0.0:${PORT:-3000} —— 后台管理: / , 前台站点: /?view=home"
exec node server.js
