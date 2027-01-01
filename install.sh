#!/usr/bin/env bash
# ============================================================
# 小说管理系统 — 零基础一键安装脚本 (中文提示 · 国内网络优化版)
#
# 做什么: 检测(必要时自动安装) Docker → 自动配置国内镜像加速(可关) →
#         构建镜像 → 启动容器 → 等健康检查通过 → 打印访问地址与自动填充状态。
#         重复执行安全(幂等): 已有容器会被自动重建, 数据保存在 ./db ./data 不受影响。
#
# 网络自适应(国内服务器友好):
#   - Docker 安装多源自动切换: 官方 get.docker.com → 阿里云 → 清华 → 中科大
#   - 装完自动配置 Docker Hub 镜像加速器 + 自检生效(docker info 可见 Registry Mirrors)
#   - 基础镜像(oven/bun、node)直指可达镜像站 + 构建前预拉兜底(失败自动换站重试)
#   - 未安装 git 自动补装(apt/dnf/yum); git 不可用时自动改走压缩包下载(main/master 依序, 复用加速代理)
#   - GitHub 克隆失败时自动走加速代理(ghfast.top / gh-proxy.com / ghproxy.net)
#   - 构建期依赖源自动切国内(npm/pip/apt/playwright, 经 compose build args 注入)
#
# 四种用法:
#   1) 已在项目目录内:        bash install.sh
#   2) 任意位置(默认克隆本仓库): bash install.sh
#                             (自动克隆到 $INSTALL_DIR, 默认 ./novel-system)
#   3) 指定仓库地址:          REPO_URL=<git仓库地址> bash install.sh
#   4) 远程一键(管道执行):    curl -fsSL <脚本直链>/install.sh | REPO_URL=<仓库地址> bash
#      注意: 管道模式下无法交互提问, 若缺少 Docker 会直接给出安装指引后退出。
#
# 子命令(flag):
#   --help, -h        打印本帮助并退出
#   --uninstall       停止并移除容器, 询问是否删数据与镜像
#   --no-rebuild      仅 docker compose up -d, 不带 --build(配合已构建好的镜像)
#   --no-autofill     等价 AUTO_FILL=0, 不自动导入规则/任务
#   --update          git pull --ff-only 后走正常安装流程(升级前自动备份 DB)
#   --health          快速健康检查(容器运行 + HTTP 200 from :3000 + DB 文件存在)
#                     返回 0=健康, 1=不健康; 比 --doctor 简单(只 pass/fail, 无诊断细节)
#   --status          打印当前运行状态(容器/版本/数据大小) 后退出, 不安装
#   --info            打印系统信息(版本/提交/DB 与数据大小/Docker 状态/站点·规则·书籍计数)
#                     比 --status 详细, 比 --doctor 少诊断; 只读后退出, 不安装
#   --version         打印当前版本(git 短哈希 + 提交日期) 后退出, 不安装(只读, 无副作用)
#   --backup          手动备份 db + data → db.bak.<ts> 与 data.bak.<ts> (保留最近 5 份) 后退出
#   --restore         列出 db 备份, 选一份恢复(停容器→安全网备份→覆盖 db→匹配时间戳的 data) 后退出
#                     非交互模式默认选最新备份; 不自动启动容器, 提示用户运行 `bash install.sh --no-rebuild`
#   --rollback        列出 db 备份, 选一份回滚(停容器→恢复→重启) 后退出
#                     与 --restore 类似, 但默认即最新且自动重启容器; 两者均保留以兼容旧用法
#   --logs            打印 install.log 尾部 + 容器最近日志 后退出(便于排查/反馈)
#   --doctor          健康诊断: 13 项检查(Docker/磁盘/内存/端口/容器/DB/版本/日志) 后退出
#   --upgrade-config  配置迁移检查: 校验 .env/.heis-installed-version/DB schema, 必要时修复 后退出
#   --reset           恢复出厂设置: 停容器→删 db/data/备份/install.log/版本标记
#                     (代码与配置不动, 确认后才执行) 后退出
#   --export-rules    导出全部规则为 JSON 后退出, 不安装
#                     用法: bash install.sh --export-rules [filename]
#                     不传 filename → JSON 输出到 stdout(便于管道: ... | jq .)
#                     传 filename   → 写入指定文件(覆盖)
#                     数据源: GET /api/admin/rules?full=1 (heis 原生格式, 含 config 字段)
#                     仅本机服务可达时使用(dev/prod 容器均暴露 :3000)
#   --import-rules    从 JSON 文件导入规则(经 legado 转换器)后退出, 不安装
#                     用法: bash install.sh --import-rules <filename>
#                     filename: legado 书源 JSON 文件路径(数组或单对象, yckceo 等格式)
#                     调用: POST /api/admin/rules/import-legado {json: <文件内容>}
#                     注: --export-rules 输出是 heis 原生格式, --import-rules 输入是 legado
#                     格式, 二者非对称(heis 规则含非 legado 可表达的字段); 互导会丢字段。
#
# 可配置环境变量:
#   USE_CN_MIRROR          空=自动探测; 1=强制国内镜像; 0=禁用(全走海外官方源)
#   REGISTRY_MIRRORS       逗号分隔的 Docker Hub 加速器清单(覆盖默认)
#   SKIP_REGISTRY_MIRROR   1=不改动 /etc/docker/daemon.json
#   NPM_REGISTRY / PIP_INDEX_URL / DEBIAN_MIRROR / PLAYWRIGHT_DOWNLOAD_HOST
#                          构建期镜像源(自动模式会导出默认值, 也可手动覆盖)
#   BUN_IMAGE / NODE_IMAGE / PYTHON_IMAGE
#                          基础镜像直指镜像站(国内模式自动探测注入; BuildKit 拉取最稳路径)
#   REBUILD                1=带 --build(默认); 0=仅 up -d(等价 --no-rebuild)
#   NO_BACKUP              1=跳过升级前自动 DB 备份(默认备份 db/ 保留最近 3 份)
#   AUTO_FILL / AUTO_FILL_RULES / HOST_PORT / WAIT_TIMEOUT / REPO_URL / INSTALL_DIR
#   ENABLE_TRANSLATE       1=启动本地翻译服务(端口3016, OPUS-MT 英文翻译); 0=不启动(默认)
#                          繁体即时转换不需此服务; 英文翻译需先启用再在后台触发批量翻译
#
# 退出码: 0 成功; 非 0 失败(会打印中文排查清单)
# ============================================================
set -euo pipefail

# ---------- 早期 flag 解析(必须在任何工作前, --help 立即响应) ----------
# REBUILD: 1=带 --build(默认); 0=仅 up -d(配合已构建好的镜像, 等价 --no-rebuild)
REBUILD="${REBUILD:-1}"
# DO_UPDATE: 1=在 PROJECT_DIR 定位后先 git pull --ff-only 再走正常安装流程
DO_UPDATE="${DO_UPDATE:-0}"
# STATUS_ONLY / ROLLBACK_ONLY: 1=执行对应只读/恢复子命令后 exit 0, 不进入安装流程
STATUS_ONLY="${STATUS_ONLY:-0}"
ROLLBACK_ONLY="${ROLLBACK_ONLY:-0}"
# BACKUP_ONLY / RESTORE_ONLY: 1=执行手动备份/恢复子命令后 exit 0, 不进入安装流程
BACKUP_ONLY="${BACKUP_ONLY:-0}"
RESTORE_ONLY="${RESTORE_ONLY:-0}"
# LOGS_ONLY: 1=打印 install.log + 容器日志尾部后 exit 0, 不进入安装流程
LOGS_ONLY="${LOGS_ONLY:-0}"
# RESET_ONLY: 1=执行恢复出厂设置(删数据/备份/标记, 保留代码)后 exit 0
RESET_ONLY="${RESET_ONLY:-0}"
# DOCTOR_ONLY: 1=执行健康诊断(13 项检查)后 exit 0, 不进入安装流程
DOCTOR_ONLY="${DOCTOR_ONLY:-0}"
# UPGRADE_CONFIG_ONLY: 1=执行配置迁移检查后 exit 0, 不进入安装流程
UPGRADE_CONFIG_ONLY="${UPGRADE_CONFIG_ONLY:-0}"
# ba: VERSION_ONLY: 1=打印当前版本(git 短哈希 + 提交日期)后 exit 0(只读, 不写 install.log)
VERSION_ONLY="${VERSION_ONLY:-0}"
# bb: INFO_ONLY: 1=打印系统信息(版本/提交/DB 与数据大小/Docker/数据计数)后 exit 0
# (只读, 不写 install.log; 比 --status 详细, 比 --doctor 少诊断)
INFO_ONLY="${INFO_ONLY:-0}"
# bc: HEALTH_ONLY: 1=快速健康检查(容器运行 + HTTP 200 from :3000 + DB 文件存在)
# 返回 0=健康, 1=不健康; 比 --doctor 简单(只 pass/fail, 无诊断细节), 适合 cron/监控脚本调用
HEALTH_ONLY="${HEALTH_ONLY:-0}"
# bd: EXPORT_RULES_ONLY: 1=导出全部规则为 JSON 后 exit 0(只读 API, 不写 install.log, 不安装)
# 用法: bash install.sh --export-rules [filename]; 不传 filename 输出到 stdout
EXPORT_RULES_ONLY="${EXPORT_RULES_ONLY:-0}"
EXPORT_RULES_FILE="${EXPORT_RULES_FILE:-}"
# bd: IMPORT_RULES_ONLY: 1=从 JSON 文件导入规则后 exit 0(写 API, 不写 install.log, 不安装)
# 用法: bash install.sh --import-rules <filename>; 文件需 legado 书源 JSON 格式
IMPORT_RULES_ONLY="${IMPORT_RULES_ONLY:-0}"
IMPORT_RULES_FILE="${IMPORT_RULES_FILE:-}"
case "${1:-}" in
  --help|-h)
    # 打印脚本顶部 doc comment 块(2~75 行, 含子命令/环境变量/退出码说明)作为帮助
    sed -n '2,75p' "$0"
    exit 0
    ;;
  --no-rebuild)
    REBUILD=0
    ;;
  --no-autofill)
    AUTO_FILL=0
    ;;
  --update)
    DO_UPDATE=1
    ;;
  --status)
    STATUS_ONLY=1
    ;;
  --info)
    INFO_ONLY=1
    ;;
  --health)
    HEALTH_ONLY=1
    ;;
  --version)
    VERSION_ONLY=1
    ;;
  --backup)
    BACKUP_ONLY=1
    ;;
  --restore)
    RESTORE_ONLY=1
    ;;
  --rollback)
    ROLLBACK_ONLY=1
    ;;
  --logs)
    LOGS_ONLY=1
    ;;
  --doctor)
    DOCTOR_ONLY=1
    ;;
  --upgrade-config)
    UPGRADE_CONFIG_ONLY=1
    ;;
  --reset)
    RESET_ONLY=1
    ;;
  --export-rules)
    EXPORT_RULES_ONLY=1
    EXPORT_RULES_FILE="${2:-}"
    ;;
  --import-rules)
    IMPORT_RULES_ONLY=1
    IMPORT_RULES_FILE="${2:-}"
    ;;
esac

# ---------- install.log 轮转(单次保留 current + 1 份, > 1 MB 触发) ----------
# --logs / --reset / --version / --info / --health / --export-rules / --import-rules 等只读/清理
# 子命令不触发轮转 (--logs 要读完整 install.log, --reset 即将删 install.log, --version/--info
# /--health/--export-rules/--import-rules 是纯查询/单次 API 调用不应写 install.log; 轮转它们会破坏语义)
if [ "$LOGS_ONLY" = "0" ] && [ "$RESET_ONLY" = "0" ] && [ "$VERSION_ONLY" = "0" ] && [ "$INFO_ONLY" = "0" ] && [ "$HEALTH_ONLY" = "0" ] && [ "$EXPORT_RULES_ONLY" = "0" ] && [ "$IMPORT_RULES_ONLY" = "0" ] && [ -f "install.log" ]; then
  # 跨平台取文件大小字节: Linux 用 stat -c %s, macOS/BSD 用 stat -f %z
  LOG_SIZE=$(stat -c %s install.log 2>/dev/null || stat -f %z install.log 2>/dev/null || echo 0)
  if [ "${LOG_SIZE:-0}" -gt 1048576 ]; then
    mv install.log install.log.1
  fi
fi

# ---------- install.log: 全程会话日志(支持/调试用; .gitignore 已含 *.log) ----------
# --logs/--reset/--version/--info/--health/--export-rules/--import-rules 不 tee 进 install.log:
# --logs 要读 install.log 不能边读边写; --reset 要删 install.log 不能边删边写;
# --version/--info/--health 是纯查询不应创建 install.log; --export-rules 要写 stdout 不能边写
# 边 tee; --import-rules 是单次 API 调用无需会话日志; --help 走 sed 早退不经此行无影响
# --status/--rollback/--update/--uninstall 仍 tee(便于回看; 与既有行为一致)
if [ "$LOGS_ONLY" = "0" ] && [ "$RESET_ONLY" = "0" ] && [ "$VERSION_ONLY" = "0" ] && [ "$INFO_ONLY" = "0" ] && [ "$HEALTH_ONLY" = "0" ] && [ "$EXPORT_RULES_ONLY" = "0" ] && [ "$IMPORT_RULES_ONLY" = "0" ]; then
  exec > >(tee -a install.log) 2>&1
fi

# ---------- 可配置项(均可用环境变量覆盖) ----------
REPO_URL="${REPO_URL:-}"            # 克隆仓库地址(不填则用 DEFAULT_REPO_URL)
DEFAULT_REPO_URL="https://github.com/u4399com-beep/heis.git"
INSTALL_DIR="${INSTALL_DIR:-}"      # 克隆目录(仅克隆模式生效, 默认 当前目录/novel-system)
APP_NAME="novel-system"             # 容器/服务名(与 docker-compose.yml 保持一致)
HOST_PORT="${HOST_PORT:-3000}"      # 期望的宿主机端口(用于占用检测提示)
WAIT_TIMEOUT="${WAIT_TIMEOUT:-300}" # 健康检查最长等待(秒)
GET_DOCKER_URL="https://get.docker.com"   # 官方安装脚本(多源候选之一)
USE_CN_MIRROR="${USE_CN_MIRROR:-}"  # 空=自动探测; 1=强制国内镜像; 0=禁用 —— 必须预初始化:
                                    # set -u 下引用未定义变量直接崩溃(vv 收官修复的用户实锤故障:
                                    # 二次运行检测到 Docker 已装, 该变量从未赋值 → unbound variable 崩溃)

# 国内构建源(自动模式导出默认值; 手动覆盖优先)
NPM_REGISTRY="${NPM_REGISTRY:-}"          # 例: https://registry.npmmirror.com
PIP_INDEX_URL="${PIP_INDEX_URL:-}"        # 例: https://mirrors.aliyun.com/pypi/simple/
DEBIAN_MIRROR="${DEBIAN_MIRROR:-}"        # 例: mirrors.aliyun.com (主机名段, 不带 scheme/路径)
PLAYWRIGHT_DOWNLOAD_HOST="${PLAYWRIGHT_DOWNLOAD_HOST:-}" # 例: https://npmmirror.com/mirrors/playwright
BUN_IMAGE="${BUN_IMAGE:-}"                # 例: docker.m.daocloud.io/oven/bun:1.3
NODE_IMAGE="${NODE_IMAGE:-}"              # 例: docker.m.daocloud.io/library/node:22.11-slim
PYTHON_IMAGE="${PYTHON_IMAGE:-}"          # 例: docker.m.daocloud.io/library/python:3.12-slim

# Docker 安装源候选(官方优先, 失败自动降级国内镜像)
DOCKER_CE_MIRRORS=(
  "https://mirrors.aliyun.com/docker-ce"
  "https://mirrors.tuna.tsinghua.edu.cn/docker-ce"
  "https://mirrors.ustc.edu.cn/docker-ce"
)

# Docker Hub 镜像加速 host 候选(基础镜像直指拉取用, 与 REGISTRY_MIRROR_DEFAULTS 同站去 scheme)
# 存活性实测(vv 收官轮, 真网双探 /v2/ 与 node:22.11-slim manifest):
#   401=标准 registry 质询(最可信) 403=有响应(可能挡 curl UA) 302=重定向型代理; 000=不可达剔除
#   剔除 docker.rainbond.cc(全超时); 新增 docker.aityp.com / docker.hlmirror.com
REGISTRY_HOST_CANDIDATES=(
  "docker.m.daocloud.io"
  "docker.1ms.run"
  "docker.aityp.com"
  "docker.xuanyuan.me"
  "hub.rat.dev"
  "docker.1panel.live"
  "docker.hlmirror.com"
)

# Docker Hub 镜像加速器默认清单(写入 /etc/docker/daemon.json, 与上同站带 scheme)
REGISTRY_MIRROR_DEFAULTS=(
  "https://docker.m.daocloud.io"
  "https://docker.1ms.run"
  "https://docker.aityp.com"
  "https://docker.xuanyuan.me"
  "https://hub.rat.dev"
  "https://docker.1panel.live"
  "https://docker.hlmirror.com"
)
REGISTRY_MIRRORS="${REGISTRY_MIRRORS:-}"        # 逗号分隔覆盖默认
SKIP_REGISTRY_MIRROR="${SKIP_REGISTRY_MIRROR:-0}" # 1=不碰 daemon.json

# GitHub 克隆加速代理前缀(直连失败时依序尝试)
GH_PROXY_PREFIXES=(
  "https://ghfast.top/"
  "https://gh-proxy.com/"
  "https://ghproxy.net/"
)

# ---------- 自动填充开关(ss-a): 透传给容器(与 docker-compose.yml environment 对应) ----------
# AUTO_FILL=1       装完即自动导入采集规则并启动「自动填充·」任务快速填满网站
# AUTO_FILL=0       只部署系统不预填内容(也可装完后在管理面板手动建规则/任务)
# AUTO_FILL_RULES   逗号分隔站点 key 清单(默认不含 pili —— 霹雳书屋依赖 scrapling 桥可选件)
AUTO_FILL="${AUTO_FILL:-1}"
AUTO_FILL_RULES="${AUTO_FILL_RULES:-fanqie,qimao,deqixs,80ge,jhssd,ttkan,bqg713}"
export AUTO_FILL AUTO_FILL_RULES

# ---------- 彩色中文输出 ----------
if [ -t 1 ]; then
  C_G=$'\033[32m'; C_Y=$'\033[33m'; C_R=$'\033[31m'; C_B=$'\033[36m'; C_0=$'\033[0m'
else
  C_G=""; C_Y=""; C_R=""; C_B=""; C_0=""
fi
info() { printf '%s\n' "${C_B}[信息]${C_0} $*"; }
ok()   { printf '%s\n' "${C_G}[完成]${C_0} $*"; }
warn() { printf '%s\n' "${C_Y}[注意]${C_0} $*"; }
err()  { printf '%s\n' "${C_R}[错误]${C_0} $*" >&2; }

# bd: --export-rules 不传 filename 时, info/ok/warn 改走 stderr, 让 stdout 只剩纯 JSON
# (便于管道消费: bash install.sh --export-rules | jq . ; 早期 INTERACTIVE warn 与
# PROJECT_DIR info 也会经此重定向走 stderr, stdout 严格只剩 JSON 数组)
if [ "$EXPORT_RULES_ONLY" = "1" ] && [ -z "$EXPORT_RULES_FILE" ]; then
  info() { printf '%s\n' "${C_B}[信息]${C_0} $*" >&2; }
  ok()   { printf '%s\n' "${C_G}[完成]${C_0} $*" >&2; }
  warn() { printf '%s\n' "${C_Y}[注意]${C_0} $*" >&2; }
fi

# 失败兜底: 零基础用户也能拿着清单去排查
# trap on_error EXIT 模式: 任何退出(含显式 exit 1)均触发, 内部以 $? 区分成败
on_error() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    err "安装失败 (退出码 ${code})。常见原因排查清单:"
    err "  1) Docker 守护进程未运行 → 尝试: sudo systemctl start docker (macOS 打开 Docker Desktop)"
    err "  2) 无权限操作 Docker     → 尝试: sudo bash install.sh , 或把当前用户加入 docker 组后重新登录"
    err "  3) 端口 ${HOST_PORT} 被占用 → 修改 docker-compose.yml 中 ports 左侧端口"
    err "  4) 构建内存/磁盘不足     → 首次构建约需 4GB 内存(2GB 会 OOM)、4GB 磁盘; 关闭大程序后重试"
    err "  5) 国内网络问题          → 本脚本已自动切换国内镜像源; 若仍失败请检查代理/防火墙,"
    err "     或用 USE_CN_MIRROR=1 强制国内源重试, 加速器清单可用 REGISTRY_MIRRORS=地址1,地址2 覆盖"
    err "     基础镜像拉取仍超时可手动指定: BUN_IMAGE=<镜像站>/oven/bun:1.3 NODE_IMAGE=<镜像站>/library/node:22.11-slim bash install.sh"
    err "  6) 更多见项目内 DEPLOY.md『常见问题』"
  fi
}
trap on_error EXIT

# ---------- 交互检测: 管道执行(curl | bash)时无法提问 ----------
INTERACTIVE=1
if [ ! -t 0 ]; then
  INTERACTIVE=0
  warn "检测到非交互执行(管道), 全程不再询问; 如需安装 Docker 请先手动安装后重跑本脚本"
fi

ask_yes_no() { # ask_yes_no <提示>  → 0=是 1=否; 非交互一律返回 1
  local q="$1" ans=""
  [ "$INTERACTIVE" -eq 1 ] || return 1
  while true; do
    read -r -p "$(printf '%s' "${C_Y}[询问]${C_0} ${q} [Y/n]: ")" ans || return 1
    case "$ans" in
      ""|y|Y|yes|YES|是) return 0 ;;
      n|N|no|NO|否)      return 1 ;;
      *) warn "请输入 y 或 n" ;;
    esac
  done
}

# ---------- sudo 预备(非 root 时尽量借 sudo) ----------
SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

# ---------- --logs 子命令: 打印 install.log 尾部 + 容器最近日志, 后退出 ----------
if [ "$LOGS_ONLY" = "1" ]; then
  # 关闭 on_error trap: --logs 是只读子命令, 任何失败都不应触发安装失败排查清单
  trap - EXIT
  info "heis 日志摘要"
  info "═══════════════════════════════════════════════"
  # 1) install.log 尾部 50 行(若存在)
  if [ -f "install.log" ]; then
    info "📄 install.log (最近 50 行):"
    tail -n 50 install.log 2>/dev/null | sed 's/^/  | /' || warn "install.log 读取失败"
  else
    info "📄 install.log not found (尚未安装或首次运行)"
  fi
  info ""
  # 2) docker compose logs 尾部 30 行(Docker 不可用则跳过)
  LOGS_DOCKER=()
  if ! command -v docker >/dev/null 2>&1; then
    warn "🐳 Docker 未安装 — 容器日志略过"
  elif docker info >/dev/null 2>&1; then
    LOGS_DOCKER=(docker)
  elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
    LOGS_DOCKER=($SUDO docker)
    warn "🐳 Docker 守护进程需 sudo 访问, 下列命令将以 sudo 执行"
  else
    warn "🐳 Docker 守护进程未运行 — 容器日志略过"
  fi
  if [ "${#LOGS_DOCKER[@]}" -gt 0 ]; then
    if "${LOGS_DOCKER[@]}" compose version >/dev/null 2>&1 && [ -f "docker-compose.yml" ]; then
      info "🐳 docker compose logs (最近 30 行):"
      "${LOGS_DOCKER[@]}" compose logs --tail 30 2>&1 | tail -n 30 | sed 's/^/  | /' || warn "compose logs 读取失败"
    else
      info "🐳 docker logs ${APP_NAME:-novel-system} (最近 30 行):"
      "${LOGS_DOCKER[@]}" logs --tail 30 "${APP_NAME:-novel-system}" 2>&1 | tail -n 30 | sed 's/^/  | /' || warn "docker logs 读取失败"
    fi
  fi
  info "═══════════════════════════════════════════════"
  ok "日志打印完成 (exit 0)"
  exit 0
fi

# ---------- --reset 子命令: 恢复出厂设置(删数据/备份/标记, 保留代码) ----------
if [ "$RESET_ONLY" = "1" ]; then
  if [ ! -f "docker-compose.yml" ]; then
    trap - EXIT
    err "未在当前目录找到 docker-compose.yml — 请进入 heis 项目目录后执行: bash install.sh --reset"
    exit 1
  fi
  info "🔄 准备恢复出厂设置..."
  # 1) 询问用户(非交互模式默认拒绝, 不做任何破坏性动作 — 非交互安全)
  RESET_PROMPT="确认恢复出厂设置? 这会删除: 数据库(db/custom.db) + 封面/下载(data/) + 备份(db.bak.*) + .heis-installed-version 标记 + install.log。代码与配置不动。[y/N]"
  if [ "$INTERACTIVE" -ne 1 ]; then
    warn "非交互模式(管道), 默认不执行: ${RESET_PROMPT}"
    info "如确需重置: 进入 heis 项目目录后交互执行: bash install.sh --reset"
    exit 0
  fi
  if ! ask_yes_no "${RESET_PROMPT}"; then
    info "已取消, 未做任何更改"
    exit 0
  fi
  # 2) 停容器(用户确认后; 优先 compose v2, 兼容旧版; Docker 不可用则跳过, 数据照删)
  RESET_DOCKER=()
  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      RESET_DOCKER=(docker)
    elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      RESET_DOCKER=($SUDO docker)
    fi
  fi
  if [ "${#RESET_DOCKER[@]}" -gt 0 ] && "${RESET_DOCKER[@]}" compose version >/dev/null 2>&1; then
    info "停止容器 (docker compose down)..."
    "${RESET_DOCKER[@]}" compose down 2>/dev/null || warn "compose down 失败, 继续(数据将删除)"
  else
    warn "Docker / Compose 不可用, 跳过容器停止(数据将直接删除)"
  fi
  # 3) 删除数据/备份/标记/日志(代码与配置不动)
  info "删除数据/备份/标记/日志..."
  rm -rf db data db.bak.* 2>/dev/null || warn "数据目录删除部分失败, 请手动: rm -rf db data db.bak.*"
  rm -f .heis-installed-version install.log install.log.1 2>/dev/null || warn "标记/日志删除部分失败"
  # 关闭 on_error trap: --reset 用户已确认, 任何残留不应触发安装失败排查清单
  trap - EXIT
  ok "✅ 已恢复出厂设置, 请运行 \`bash install.sh\` 重新安装"
  exit 0
fi

# ---------- --uninstall 子命令(需 helper 与 SUDO 就绪后处理) ----------
if [ "${1:-}" = "--uninstall" ]; then
  if [ ! -f "docker-compose.yml" ]; then
    err "未在当前目录找到 docker-compose.yml — 请进入 heis 项目目录后执行: bash install.sh --uninstall"
    exit 1
  fi
  info "开始卸载 heis..."
  # 与主流程同口径: 探测 docker + SUDO, 构造 DOCKER 数组(用于 compose v2)
  UNINSTALL_DOCKER=(docker)
  if command -v docker >/dev/null 2>&1; then
    if ! docker info >/dev/null 2>&1 && [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      UNINSTALL_DOCKER=($SUDO docker)
    fi
    # 停容器(优先 compose v2, 兼容旧版独立命令)
    if "${UNINSTALL_DOCKER[@]}" compose version >/dev/null 2>&1; then
      info "停止并移除容器..."
      "${UNINSTALL_DOCKER[@]}" compose down --remove-orphans || warn "compose down 失败, 可手动: docker rm -f novel-system novel-scrapling-bridge"
    elif command -v docker-compose >/dev/null 2>&1; then
      info "停止并移除容器(旧版 docker-compose)..."
      docker-compose down --remove-orphans || warn "docker-compose down 失败"
    else
      warn "未检测到 Docker Compose, 跳过容器停止; 如有残留请手动: docker rm -f novel-system novel-scrapling-bridge"
    fi
  else
    warn "未检测到 Docker, 跳过容器与镜像清理; 如有残留请手动: docker rm -f novel-system novel-scrapling-bridge"
  fi
  # 询问数据
  if ask_yes_no "是否删除数据(db/custom.db, data/)?"; then
    rm -rf db data
    ok "数据目录 ./db ./data 已删除"
  else
    info "数据目录 ./db ./data 已保留(可手动 rm -rf db data 清除)"
  fi
  # 询问镜像
  if ask_yes_no "是否删除 Docker 镜像?"; then
    if command -v docker >/dev/null 2>&1 && (docker info >/dev/null 2>&1 || { [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; }); then
      "${UNINSTALL_DOCKER[@]}" compose down --rmi local --volumes 2>/dev/null || true
      ok "本地 Docker 镜像已删除"
    else
      warn "Docker 不可用, 跳过镜像删除"
    fi
  else
    info "Docker 镜像已保留"
  fi
  # 清理升级标记与安装会话日志(彻底卸载: 下次重装视为全新安装, 不残留旧版本号)
  rm -f .heis-installed-version install.log install.log.1 2>/dev/null || warn "标记/日志清理失败(不影响卸载结果)"
  ok "卸载完成。如需重装: bash install.sh"
  exit 0
fi

# ---------- 系统信息(包管理器/发行版) ----------
# (xx 轮前移到步骤 0 之前: ensure_git 自动装 git 需先知道包管理器; Docker 源配置亦复用)
PKG=""
if command -v apt-get >/dev/null 2>&1; then PKG="apt"
elif command -v dnf >/dev/null 2>&1; then PKG="dnf"
elif command -v yum >/dev/null 2>&1; then PKG="yum"
fi
REPO_ID="" ; CODENAME=""
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  REPO_ID="${ID:-}"
  # LinuxMint 等衍生版: 用上游发行版代号(Ubuntu 仓库)
  CODENAME="${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"
fi

ensure_git() { # 确保 git 存在(缺失时经系统包管理器自动装; 失败不致命, clone_repo 会走压缩包兜底)
  command -v git >/dev/null 2>&1 && return 0
  info "未检测到 git, 尝试自动安装..."
  case "$PKG" in
    apt)
      export DEBIAN_FRONTEND=noninteractive
      $SUDO apt-get update -y && $SUDO apt-get install -y git
      ;;
    dnf) $SUDO dnf install -y git ;;
    yum) $SUDO yum install -y git ;;
    *)   warn "无法识别包管理器(非 apt/dnf/yum), 跳过 git 自动安装"; return 1 ;;
  esac
}

# ============================================================
# 网络探测工具
# ============================================================
probe_url() { # probe_url <url> [connect超时秒, 默认5] → 0=可达
  local url="$1" t="${2:-5}"
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --connect-timeout "$t" --max-time $((t * 3)) -o /dev/null "$url" 2>/dev/null
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T "$t" -t 1 -O /dev/null "$url" 2>/dev/null
  else
    return 2
  fi
}

git_probe() { # git_probe <超时秒> <仓库url> → 0=可达
  local t="$1" url="$2"
  if command -v timeout >/dev/null 2>&1; then
    timeout "$t" git ls-remote --exit-code "$url" HEAD >/dev/null 2>&1
  else
    git ls-remote --exit-code "$url" HEAD >/dev/null 2>&1
  fi
}

fetch_tarball() { # fetch_tarball <仓库url> <目标目录> — 无 git(或克隆全败)时的压缩包兜底
  # 从 https://github.com/OWNER/REPO 推导归档直链, main → master 依序,
  # 每个分支先试直连再试 GH_PROXY_PREFIXES 加速代理, 下载后解包到目标目录。
  local url="$1" dest="$2" p branch tmp inner
  case "$url" in
    https://github.com/*) ;;
    *) warn "非 GitHub 仓库地址, 无压缩包兜底通道: ${url}"; return 1 ;;
  esac
  local repo_path="${url#https://github.com/}"
  repo_path="${repo_path%.git}"
  for branch in main master; do
    local candidates=("https://github.com/${repo_path}/archive/refs/heads/${branch}.tar.gz")
    for p in "${GH_PROXY_PREFIXES[@]}"; do
      candidates+=("${p}https://github.com/${repo_path}/archive/refs/heads/${branch}.tar.gz")
    done
    local arch
    for arch in "${candidates[@]}"; do
      info "尝试压缩包下载: ${arch}"
      tmp="$(mktemp -d)" || return 1
      if curl -fsSL --connect-timeout 10 --max-time 300 -o "${tmp}/repo.tar.gz" "$arch" 2>/dev/null \
        || wget -q -T 10 -t 1 -O "${tmp}/repo.tar.gz" "$arch" 2>/dev/null; then
        if tar -xzf "${tmp}/repo.tar.gz" -C "$tmp" 2>/dev/null; then
          inner="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | head -n 1)"
          if [ -n "$inner" ]; then
            mkdir -p "$dest"
            # cp 失败必须兜住(磁盘满/权限/dest 异常): 本函数仅在 if 条件上下文被调用,
            # set -e 不会杀脚本, 不守卫会带着假成功 ok+return 0 继续跑(xx-c 复审实证)
            cp -a "$inner"/. "$dest"/ || { rm -rf "$tmp"; return 1; }
            rm -rf "$tmp"
            ok "压缩包下载并解包完成 → ${dest}"
            return 0
          fi
          warn "压缩包内容异常(无顶层目录)"
        else
          warn "压缩包解压失败(文件可能不完整)"
        fi
      else
        warn "压缩包下载失败, 换下一个源重试..."
      fi
      rm -rf "$tmp"
    done
  done
  return 1
}

probe_registry_host() { # probe_registry_host <host> → 0=可达(任意 HTTP 响应含 401 都算; 000=连不上)
  local h="$1" code="000"
  if command -v curl >/dev/null 2>&1; then
    # 注意: curl 失败时 -w 也会输出 000(vv-a 复审实证), 不能再 `|| echo 000` 追加 ——
    # 否则 code="000000" != "000", 不可达主机被误判可达, pick 永远返回第一个候选,
    # 「全挂→daemon.json 加速器兜底」路径成死代码。改为经赋值退出码归一:
    code="$(curl -sS --connect-timeout 4 --max-time 8 -o /dev/null -w '%{http_code}' "https://${h}/v2/" 2>/dev/null)" || code="000"
  fi
  [ -n "$code" ] && [ "$code" != "000" ]
}

pick_registry_host() { # 输出首个可达的镜像加速 host; 全不可达则返回 1
  local h
  for h in "${REGISTRY_HOST_CANDIDATES[@]}"; do
    if probe_registry_host "$h"; then
      printf '%s\n' "$h"
      return 0
    fi
  done
  return 1
}

clone_repo() { # clone_repo <仓库地址> <目标目录>
  local url="$1" dest="$2"
  if [ -d "${dest}/.git" ]; then
    if command -v git >/dev/null 2>&1; then
      info "目录已存在, 更新代码: ${dest}"
      git -C "$dest" pull --ff-only || warn "git pull 失败, 使用现有代码继续"
    else
      warn "目录已存在但系统未安装 git, 跳过在线更新, 使用现有代码继续"
      warn "如需在线升级: 先安装 git (Ubuntu/Debian: apt install -y git; CentOS: yum install -y git) 后重跑"
    fi
    return 0
  fi
  if ! command -v git >/dev/null 2>&1; then
    warn "未检测到 git 且目录不是 git 仓库, 改走压缩包方式下载..."
    if fetch_tarball "$url" "$dest"; then return 0; fi
    err "压缩包下载也失败。请检查网络后重试, 或先安装 git 后重跑(脚本会自动装):"
    err "  Ubuntu/Debian: apt install -y git    CentOS/RHEL: yum install -y git"
    return 1
  fi
  if git_probe 10 "$url"; then
    info "克隆仓库 ${url} → ${dest}"
    git clone --depth 1 "$url" "$dest"
    return 0
  fi
  warn "GitHub 直连失败(国内网络常见), 尝试加速代理..."
  local p proxied
  for p in "${GH_PROXY_PREFIXES[@]}"; do
    proxied="${p}${url}"
    if git_probe 12 "$proxied"; then
      info "使用加速源 ${p} 克隆..."
      git clone --depth 1 "$proxied" "$dest" || continue
      # origin 指回官方地址, 便于后续正常 git pull/升级
      git -C "$dest" remote set-url origin "$url" 2>/dev/null || true
      return 0
    fi
  done
  warn "git 克隆全败(直连与加速代理均不可达), 最后尝试压缩包方式..."
  if fetch_tarball "$url" "$dest"; then return 0; fi
  err "仓库获取失败(克隆与压缩包均不可达)。请检查网络后重试, 或:"
  err "  A) 手动下载项目压缩包解压后, 进入目录执行 bash install.sh"
  err "  B) 换可用网络/代理后重跑"
  return 1
}

# ============================================================
# 步骤 0: 定位项目目录(当前目录 or 克隆)
# ============================================================
PROJECT_DIR=""
if [ -f "docker-compose.yml" ] && [ -f "Dockerfile" ]; then
  PROJECT_DIR="$(pwd)"
  info "在当前目录发现项目: ${PROJECT_DIR}"
else
  if [ -z "$REPO_URL" ]; then
    REPO_URL="$DEFAULT_REPO_URL"
    info "未指定 REPO_URL, 使用默认仓库: ${REPO_URL}"
  fi
  DEST="${INSTALL_DIR:-${PWD}/novel-system}"
  ensure_git || warn "git 暂不可用, 克隆阶段将自动改走压缩包方式"
  clone_repo "$REPO_URL" "$DEST"
  PROJECT_DIR="$DEST"
fi
cd "$PROJECT_DIR"
for f in docker-compose.yml Dockerfile docker-entrypoint.sh \
         docker/autofill.mjs docker/autofill-rules.json \
         mini-services/bqg713-proxy/index.ts mini-services/fetch-relay/index.ts \
         mini-services/qimao-proxy/index.ts mini-services/deqixs-proxy/index.ts \
         mini-services/xjp-proxy/index.ts; do
  if [ ! -f "$f" ]; then err "缺少文件 ${f}, 仓库不完整, 请重新克隆"; exit 1; fi
done

# ============================================================
# 子命令: --status / --rollback / --update (PROJECT_DIR 定位后, 主流程之前)
# --status / --rollback 走完即 exit 0, 不进入下面的 Docker 安装/构建流程。
# --update 仅在 PROJECT_DIR 是 git 仓库时执行 git pull --ff-only, 之后继续走正常安装。
# ============================================================

# ---------- --status: 打印当前运行状态后退出(只读) ----------
if [ "$STATUS_ONLY" = "1" ]; then
  info "heis 运行状态 (project: ${PROJECT_DIR})"
  info "═══════════════════════════════════════════════"
  # heis git 版本
  GIT_HEAD_S=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
  info "📦 heis 版本:    ${GIT_HEAD_S}"
  # DB / data 大小(当前目录 = PROJECT_DIR, 经 cd "$PROJECT_DIR")
  if [ -d "db" ]; then
    info "💾 数据库目录:  $(du -sh db 2>/dev/null | awk '{print $1}')"
  else
    info "💾 数据库目录:  不存在(尚未初始化)"
  fi
  if [ -d "data" ]; then
    info "📁 数据目录:    $(du -sh data 2>/dev/null | awk '{print $1}')"
  else
    info "📁 数据目录:    不存在(尚未生成下载产物/封面)"
  fi

  # Docker 容器/镜像状态(Docker 不可用时优雅降级, 仍 exit 0)
  info ""
  STATUS_DOCKER=()
  if ! command -v docker >/dev/null 2>&1; then
    warn "Docker 未安装 — 容器与镜像状态略过"
  elif docker info >/dev/null 2>&1; then
    STATUS_DOCKER=(docker)
  elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
    STATUS_DOCKER=($SUDO docker)
    warn "Docker 守护进程需 sudo 访问, 下列命令将以 sudo 执行"
  else
    warn "Docker 守护进程未运行 — 容器与镜像状态略过"
  fi
  if [ "${#STATUS_DOCKER[@]}" -gt 0 ]; then
    info "🐳 Docker:      $(docker --version 2>/dev/null || "${STATUS_DOCKER[@]}" --version 2>/dev/null)"
    info ""
    info "容器状态 (docker compose ps):"
    if "${STATUS_DOCKER[@]}" compose version >/dev/null 2>&1; then
      "${STATUS_DOCKER[@]}" compose ps 2>/dev/null || warn "无运行中容器"
    else
      warn "Docker Compose 不可用, 退回 docker ps:"
      "${STATUS_DOCKER[@]}" ps -a --filter "name=${APP_NAME}" 2>/dev/null || warn "无 ${APP_NAME} 容器"
    fi
    info ""
    info "容器健康 (docker inspect):"
    CONTAINER_HEALTH=$("${STATUS_DOCKER[@]}" inspect --format '{{.State.Health.Status}}' "$APP_NAME" 2>/dev/null || echo "(无 ${APP_NAME} 容器)")
    info "  ${APP_NAME}: ${CONTAINER_HEALTH}"
    info ""
    info "镜像构建时间 (docker image inspect):"
    IMAGE_DATE=$("${STATUS_DOCKER[@]}" image inspect "${APP_NAME}" --format '{{.Created}}' 2>/dev/null | head -n1 || echo "(无 ${APP_NAME} 镜像)")
    info "  ${APP_NAME}: ${IMAGE_DATE}"
  fi
  info "═══════════════════════════════════════════════"
  ok "状态打印完成 (exit 0)"
  exit 0
fi

# ---------- --info: 打印系统信息(版本/提交/DB与数据大小/Docker/数据计数)后退出 ----------
# bb: 比 --status 详细(增加 Git 分支/容器健康/数据计数 Site·Rule·Book·Chapter·Task),
# 比 --doctor 少诊断(不做端口/磁盘/内存/版本一致性检查); 只读后退出, 不安装。
# 纯查询: 不写 install.log(INFO_ONLY 已在 tee/轮转条件中排除), 不启动 Docker 安装流程。
# 数据计数: 优先用 python3 内置 sqlite3 模块(无 sqlite3 CLI 依赖); DB 不存在/表缺失/
# 查询失败时该字段显示 N/A, 不阻断整体输出。Site/Rule/Book/Chapter/Task 表名按 prisma
# schema 对齐(模型名 = 表名, 与 db/client 查询语义一致)
if [ "$INFO_ONLY" = "1" ]; then
  # 关闭 on_error trap: --info 是只读子命令, 任何失败都不应触发安装失败排查清单
  trap - EXIT
  # heis 版本 + 提交日期 + 分支(与 --version 同口径取版本, 额外补分支名)
  INFO_VER_S=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
  INFO_VER_DATE=""
  INFO_BRANCH=""
  if [ "$INFO_VER_S" != "unknown" ]; then
    INFO_VER_DATE=$(git -C "$PROJECT_DIR" show -s --format=%ci HEAD 2>/dev/null | head -n1 || echo "")
    INFO_BRANCH=$(git -C "$PROJECT_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "?")
  fi

  info "heis 系统信息 (project: ${PROJECT_DIR})"
  info "═══════════════════════════════════════════════"
  if [ -n "$INFO_VER_DATE" ]; then
    info "📦 heis 版本:    ${INFO_VER_S} (${INFO_VER_DATE})"
  else
    info "📦 heis 版本:    ${INFO_VER_S}"
  fi
  if [ -n "$INFO_BRANCH" ]; then
    info "📝 Git 分支:     ${INFO_BRANCH} (${INFO_VER_S})"
  else
    info "📝 Git 分支:     (非 git 仓库)"
  fi

  # DB 大小(优先 custom.db 单文件大小, 缺失则回落 db 目录大小, 都缺则提示未初始化)
  if [ -f "db/custom.db" ]; then
    info "💾 数据库大小:   $(du -sh db/custom.db 2>/dev/null | awk '{print $1}') (db/custom.db)"
  elif [ -d "db" ]; then
    info "💾 数据库目录:   $(du -sh db 2>/dev/null | awk '{print $1}') (无 custom.db)"
  else
    info "💾 数据库:       不存在(尚未初始化)"
  fi

  # 数据目录大小(封面/下载产物)
  if [ -d "data" ]; then
    info "📁 数据大小:     $(du -sh data 2>/dev/null | awk '{print $1}') (data/)"
  else
    info "📁 数据目录:     不存在(尚无封面/下载产物)"
  fi

  # Docker 状态(与 --status 同款探测, 单行汇总便于概览)
  INFO_DOCKER=()
  INFO_DOCKER_STATUS="未安装"
  if command -v docker >/dev/null 2>&1; then
    INFO_DOCKER_VER=$(docker --version 2>/dev/null | head -n1 | sed 's/Docker version //' || echo "unknown")
    if docker info >/dev/null 2>&1; then
      INFO_DOCKER=(docker)
      INFO_DOCKER_STATUS="运行中 (${INFO_DOCKER_VER})"
    elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      INFO_DOCKER=($SUDO docker)
      INFO_DOCKER_STATUS="运行中·sudo (${INFO_DOCKER_VER})"
    else
      INFO_DOCKER_STATUS="已安装但守护进程未运行 (${INFO_DOCKER_VER})"
    fi
  fi
  info "🐳 Docker:       ${INFO_DOCKER_STATUS}"

  # 容器状态(若有 Docker 守护进程可用)
  INFO_CONTAINER="(无 ${APP_NAME} 容器)"
  if [ "${#INFO_DOCKER[@]}" -gt 0 ]; then
    INFO_C_STATE=$("${INFO_DOCKER[@]}" inspect --format '{{.State.Status}}' "$APP_NAME" 2>/dev/null || echo "")
    INFO_C_HEALTH=$("${INFO_DOCKER[@]}" inspect --format '{{.State.Health.Status}}' "$APP_NAME" 2>/dev/null || echo "")
    if [ -n "$INFO_C_STATE" ]; then
      INFO_CONTAINER="${INFO_C_STATE}"
      [ -n "$INFO_C_HEALTH" ] && [ "$INFO_C_HEALTH" != "<nil>" ] && INFO_CONTAINER="${INFO_CONTAINER} (${INFO_C_HEALTH})"
    fi
  fi
  info "   容器状态:     ${INFO_CONTAINER}"

  # 数据计数(Site/Rule/Book/Chapter/Task) —— 优先 python3 内置 sqlite3, 失败显示 N/A
  info ""
  info "📊 数据统计:"
  if [ ! -f "db/custom.db" ]; then
    info "   (数据库文件不存在, 运行 bash install.sh 初始化)"
  elif ! command -v python3 >/dev/null 2>&1; then
    info "   (无 python3, 无法读取 SQLite 统计; 安装 python3 后重试)"
  else
    # python3 内置 sqlite3 模块查询各表行数; 表缺失/查询失败时该字段返回 N/A
    # 使用 key=value 行输出格式, shell 侧 grep+cut 解析(避免 JSON 依赖)
    INFO_STATS=$(python3 - "$PROJECT_DIR" <<'PYEOF' 2>/dev/null
import os, sqlite3, sys
db_path = os.path.join(sys.argv[1] if len(sys.argv) > 1 else ".", "db", "custom.db")
try:
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    def count(table):
        try:
            cur.execute(f"SELECT COUNT(*) FROM {table}")
            return cur.fetchone()[0]
        except Exception:
            return "N/A"
    out = []
    out.append(f"Site={count('Site')}")
    out.append(f"Rule={count('Rule')}")
    out.append(f"Book={count('Book')}")
    out.append(f"Chapter={count('Chapter')}")
    out.append(f"Task={count('Task')}")
    # 运行中任务数(Task.status='running')
    try:
        cur.execute("SELECT COUNT(*) FROM Task WHERE status = 'running'")
        out.append(f"TaskRunning={cur.fetchone()[0]}")
    except Exception:
        out.append("TaskRunning=N/A")
    conn.close()
    print("\n".join(out))
except Exception:
    # DB 损坏/锁占用等: 全部 N/A, 不阻断 shell 侧输出
    print("Site=N/A")
    print("Rule=N/A")
    print("Book=N/A")
    print("Chapter=N/A")
    print("Task=N/A")
    print("TaskRunning=N/A")
PYEOF
)
    INFO_SITE=$(printf '%s\n' "$INFO_STATS" | grep '^Site=' | head -n1 | cut -d= -f2-)
    INFO_RULE=$(printf '%s\n' "$INFO_STATS" | grep '^Rule=' | head -n1 | cut -d= -f2-)
    INFO_BOOK=$(printf '%s\n' "$INFO_STATS" | grep '^Book=' | head -n1 | cut -d= -f2-)
    INFO_CHAPTER=$(printf '%s\n' "$INFO_STATS" | grep '^Chapter=' | head -n1 | cut -d= -f2-)
    INFO_TASK=$(printf '%s\n' "$INFO_STATS" | grep '^Task=' | head -n1 | cut -d= -f2-)
    INFO_TASK_RUN=$(printf '%s\n' "$INFO_STATS" | grep '^TaskRunning=' | head -n1 | cut -d= -f2-)
    # 数字千分位格式化(便于阅读大数字; 非数字 N/A 原样输出)
    fmt_num() { case "$1" in ''|*[!0-9]*) printf '%s' "$1" ;; *) printf "%'d" "$1" 2>/dev/null || printf '%s' "$1" ;; esac; }
    info "   采集站点:     $(fmt_num "${INFO_SITE:-N/A}")"
    info "   采集规则:     $(fmt_num "${INFO_RULE:-N/A}")"
    info "   书籍数量:     $(fmt_num "${INFO_BOOK:-N/A}")"
    info "   章节总数:     $(fmt_num "${INFO_CHAPTER:-N/A}")"
    # bb: 任务总数行带"(运行中: N)"后缀, 拆成两段拼接避开 bash 解析器对
    # "$(cmd1) (lit $(cmd2))" 形态的误解(嵌套 $() + 字面 () 触发 EOF 寻找匹配 `)` 误报)
    INFO_TASK_FMT=$(fmt_num "${INFO_TASK:-N/A}")
    INFO_RUN_FMT=$(fmt_num "${INFO_TASK_RUN:-N/A}")
    info "   任务总数:     ${INFO_TASK_FMT} (运行中: ${INFO_RUN_FMT})"
  fi

  info "═══════════════════════════════════════════════"
  ok "系统信息打印完成 (exit 0)"
  exit 0
fi

# ---------- --version: 打印当前版本(git 短哈希 + 提交日期)后退出(只读, 无副作用) ----------
# ba: 与 --status 同口径取版本, 但只输出版本行(不含容器/DB/镜像信息), 便于脚本/CI 调用.
# 纯查询: 不写 install.log(VERSION_ONLY 已在 tee/轮转条件中排除), 不启动 Docker 探测.
# 仓库非 git(压缩包部署)时 git 命令失败 → 版本降级 "unknown", 日期留空, 仍 exit 0.
if [ "$VERSION_ONLY" = "1" ]; then
  GIT_VER_S=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
  GIT_VER_DATE=""
  if [ "$GIT_VER_S" != "unknown" ]; then
    GIT_VER_DATE=$(git -C "$PROJECT_DIR" show -s --format=%ci HEAD 2>/dev/null | head -n1 || echo "")
  fi
  if [ -n "$GIT_VER_DATE" ]; then
    info "heis ${GIT_VER_S} (${GIT_VER_DATE})"
  else
    info "heis ${GIT_VER_S}"
  fi
  exit 0
fi

# ---------- --doctor: 健康诊断(13 项检查) 后退出 ----------
if [ "$DOCTOR_ONLY" = "1" ]; then
  info "heis 健康诊断 (project: ${PROJECT_DIR})"
  info "═══════════════════════════════════════════════"
  DOC_PASS=0; DOC_WARN=0; DOC_FAIL=0

  doc_pass() { info "[✓] $1"; DOC_PASS=$((DOC_PASS + 1)); }
  doc_warn() { warn "[!] $1"; DOC_WARN=$((DOC_WARN + 1)); }
  doc_fail() { err  "[✗] $1"; DOC_FAIL=$((DOC_FAIL + 1)); }

  # 1. Docker 安装
  if command -v docker >/dev/null 2>&1; then
    DOC_DOCKER_VER=$(docker --version 2>/dev/null | head -n1 || echo "unknown")
    if docker info >/dev/null 2>&1; then
      doc_pass "Docker: ${DOC_DOCKER_VER}"
    elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      doc_warn "Docker: ${DOC_DOCKER_VER} (守护进程需 sudo)"
    else
      doc_warn "Docker: ${DOC_DOCKER_VER} (守护进程未运行)"
    fi
  else
    doc_fail "Docker: 未安装 (运行 bash install.sh 会自动安装)"
  fi

  # 2. Docker Compose v2
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    doc_pass "Docker Compose: $(docker compose version --short 2>/dev/null || echo 'v2')"
  else
    doc_warn "Docker Compose v2: 不可用"
  fi

  # 3. 磁盘空间
  DOC_DISK_KB=$(df -k . 2>/dev/null | awk 'NR==2{print $4}' || echo 0)
  if [ "$DOC_DISK_KB" -gt 0 ] 2>/dev/null; then
    DOC_DISK_GB=$((DOC_DISK_KB / 1024 / 1024))
    if [ "$DOC_DISK_KB" -ge 4194304 ]; then
      doc_pass "磁盘: ${DOC_DISK_GB} GB 可用 (要求 ≥ 4 GB)"
    elif [ "$DOC_DISK_KB" -ge 2097152 ]; then
      doc_warn "磁盘: ${DOC_DISK_GB} GB 可用 (建议 ≥ 4 GB)"
    else
      doc_fail "磁盘: ${DOC_DISK_GB} GB 可用 (不足 4 GB, 构建可能失败)"
    fi
  else
    doc_warn "磁盘: 无法检测 (df 失败)"
  fi

  # 4. 内存
  if [ "$(uname)" = "Darwin" ]; then
    DOC_MEM_MB=$(($(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1024 / 1024))
  else
    DOC_MEM_MB=$(free -m 2>/dev/null | awk '/^Mem:/{print $2}' || echo 0)
  fi
  if [ "$DOC_MEM_MB" -gt 0 ] 2>/dev/null; then
    if [ "$DOC_MEM_MB" -ge 2048 ]; then
      doc_pass "内存: ${DOC_MEM_MB} MB (要求 ≥ 2 GB)"
    else
      doc_fail "内存: ${DOC_MEM_MB} MB (不足 2 GB, OOM 风险)"
    fi
  else
    doc_warn "内存: 无法检测"
  fi

  # 5. 端口 3000
  if command -v ss >/dev/null 2>&1; then
    if ss -tlnp 2>/dev/null | grep -q ':3000 '; then
      doc_warn "端口 3000: 已被占用 (后台/前台仍在运行?)"
    else
      doc_pass "端口 3000: 空闲"
    fi
  elif command -v lsof >/dev/null 2>&1; then
    if lsof -i :3000 >/dev/null 2>&1; then
      doc_warn "端口 3000: 已被占用"
    else
      doc_pass "端口 3000: 空闲"
    fi
  else
    doc_warn "端口 3000: 无法检测 (ss/lsof 均不可用)"
  fi

  # 6-7. 容器运行 + 健康
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    if docker compose ps 2>/dev/null | grep -q "${APP_NAME}.*Up\|${APP_NAME}.*running"; then
      doc_pass "容器: 运行中"
      DOC_HEALTH=$(docker inspect --format '{{.State.Health.Status}}' "$APP_NAME" 2>/dev/null || echo "unknown")
      if [ "$DOC_HEALTH" = "healthy" ]; then
        doc_pass "容器健康: ${DOC_HEALTH}"
      elif [ "$DOC_HEALTH" = "starting" ]; then
        doc_warn "容器健康: ${DOC_HEALTH} (启动中)"
      else
        doc_warn "容器健康: ${DOC_HEALTH}"
      fi
    else
      doc_warn "容器: 未运行 (运行 bash install.sh 启动)"
    fi
  fi

  # 8-9. DB 文件 + 大小
  if [ -f "db/custom.db" ]; then
    doc_pass "数据库: db/custom.db ($(du -sh db/custom.db 2>/dev/null | awk '{print $1}'))"
  else
    doc_warn "数据库: 不存在 (运行 bash install.sh 初始化)"
  fi

  # 10. data 目录
  if [ -d "data" ]; then
    doc_pass "数据目录: data/ ($(du -sh data 2>/dev/null | awk '{print $1}'))"
  else
    doc_warn "数据目录: 不存在 (首次安装后自动创建)"
  fi

  # 11. heis 版本
  DOC_GIT_HEAD=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
  doc_pass "heis 版本: ${DOC_GIT_HEAD}"

  # 12. .heis-installed-version 标记
  if [ -f ".heis-installed-version" ]; then
    DOC_INSTALLED_VER=$(cat .heis-installed-version 2>/dev/null | head -n1 || echo "?")
    if [ "$DOC_INSTALLED_VER" = "$DOC_GIT_HEAD" ]; then
      doc_pass "安装标记: ${DOC_INSTALLED_VER} (与当前 HEAD 一致)"
    else
      doc_warn "安装标记: ${DOC_INSTALLED_VER} (当前 HEAD ${DOC_GIT_HEAD}, 可能升级未完成)"
    fi
  else
    doc_warn "安装标记: 不存在 (首次安装或已 --reset)"
  fi

  # 13. install.log
  if [ -f "install.log" ]; then
    doc_pass "安装日志: install.log ($(du -sh install.log 2>/dev/null | awk '{print $1}'))"
  else
    doc_warn "安装日志: 不存在 (首次安装或已清理)"
  fi

  info "═══════════════════════════════════════════════"
  info "诊断完成: ${DOC_PASS} 项通过, ${DOC_WARN} 项警告, ${DOC_FAIL} 项错误"
  trap - EXIT  # 诊断结果不触发安装失败排查清单
  if [ "$DOC_FAIL" -gt 0 ]; then
    exit 1
  fi
  exit 0
fi

# ---------- --health: 快速健康检查(容器运行 + HTTP 200 from :3000 + DB 文件存在) 后退出 ----------
# bc: 比 --doctor 简单(3 项 pass/fail, 无诊断细节), 适合 cron/监控脚本调用。
# 退出码: 0=全部通过(健康), 1=任一失败(不健康)。不写 install.log(HEALTH_ONLY 已在 tee/轮转
# 条件中排除), 不启动 Docker 安装流程。HTTP 检查用 curl(优先)或 wget 兜底, 都不可用时该项
# 标记失败但不阻断其余项检查; 超时 5s 防止慢响应拖住 cron。
if [ "$HEALTH_ONLY" = "1" ]; then
  # 关闭 on_error trap: --health 是只读检查, 任何失败都不应触发安装失败排查清单
  trap - EXIT
  HEALTH_OK=1  # 1=不健康(默认), 全部通过才置 0

  # 1. 容器运行检查(Docker 不可用则该项失败)
  HEALTH_CONTAINER="未运行"
  HEALTH_DOCKER=()
  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      HEALTH_DOCKER=(docker)
    elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      HEALTH_DOCKER=($SUDO docker)
    fi
  fi
  if [ "${#HEALTH_DOCKER[@]}" -gt 0 ]; then
    HEALTH_C_STATE=$("${HEALTH_DOCKER[@]}" inspect --format '{{.State.Status}}' "$APP_NAME" 2>/dev/null || echo "")
    if [ "$HEALTH_C_STATE" = "running" ]; then
      HEALTH_CONTAINER="运行中"
    fi
  fi

  # 2. HTTP 200 from :3000(curl 优先, wget 兜底, 都不可用则该项失败)
  HEALTH_HTTP="失败"
  HEALTH_HTTP_CODE=""
  if command -v curl >/dev/null 2>&1; then
    HEALTH_HTTP_CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://localhost:${HOST_PORT}/" 2>/dev/null || echo "000")
  elif command -v wget >/dev/null 2>&1; then
    # wget 兜底: -S 拿状态行, 提取 HTTP 码; --timeout=5 含连接+读取
    HEALTH_HTTP_CODE=$(wget -S -q -O /dev/null --timeout=5 "http://localhost:${HOST_PORT}/" 2>&1 | grep -oE 'HTTP/[0-9.]+ [0-9]+' | tail -n1 | grep -oE '[0-9]+$' || echo "000")
  fi
  if [ "$HEALTH_HTTP_CODE" = "200" ]; then
    HEALTH_HTTP="OK (HTTP 200)"
  elif [ -n "$HEALTH_HTTP_CODE" ] && [ "$HEALTH_HTTP_CODE" != "000" ]; then
    HEALTH_HTTP="失败 (HTTP ${HEALTH_HTTP_CODE})"
  else
    HEALTH_HTTP="失败 (无 curl/wget 或连接超时)"
  fi

  # 3. DB 文件存在检查
  HEALTH_DB="不存在"
  if [ -f "db/custom.db" ]; then
    HEALTH_DB="存在 ($(du -sh db/custom.db 2>/dev/null | awk '{print $1}'))"
  fi

  # 汇总判定: 容器运行 + HTTP 200 + DB 文件存在, 三项全过才健康
  if [ "$HEALTH_CONTAINER" = "运行中" ] && [ "$HEALTH_HTTP_CODE" = "200" ] && [ -f "db/custom.db" ]; then
    HEALTH_OK=0
  fi

  info "heis 健康检查 (project: ${PROJECT_DIR}, port: ${HOST_PORT})"
  info "═══════════════════════════════════════════════"
  if [ "$HEALTH_OK" -eq 0 ]; then
    info "[✓] 容器:   ${HEALTH_CONTAINER}"
    info "[✓] HTTP:   ${HEALTH_HTTP}"
    info "[✓] 数据库: ${HEALTH_DB}"
    info "═══════════════════════════════════════════════"
    ok "健康检查通过 (exit 0)"
  else
    info "[✗] 容器:   ${HEALTH_CONTAINER}"
    info "[✗] HTTP:   ${HEALTH_HTTP}"
    info "[✗] 数据库: ${HEALTH_DB}"
    info "═══════════════════════════════════════════════"
    err "健康检查未通过 (exit 1)"
  fi
  exit "$HEALTH_OK"
fi

# ---------- --export-rules: 导出全部规则为 JSON 后退出 (bd) ----------
# 用法: bash install.sh --export-rules [filename]
#   - 不传 filename: JSON 输出到 stdout(便于管道: bash install.sh --export-rules | jq .)
#   - 传 filename:   写入指定文件(覆盖; 不存在则创建)
# 数据源: GET /api/admin/rules?full=1 → {ok:true, data: Rule[]}
# Rule 字段: id/name/description/enabled/config(JSON string)/createdAt/updatedAt
# 仅本机服务可达时使用(dev/prod 容器均暴露 :3000); 服务未运行时清晰报错并退出 1。
# 与 --import-rules 非对称: export 输出 heis 原生格式(含 fetchMode/refererChain/scraplingBridgeUrl
# 等非 legado 字段), import 走 legado→heis 转换器; 互导非 round-trip, 设计如此。
# 临时文件用 $$ (PID) 后缀防并发碰撞; trap - EXIT 关闭 on_error 避免误触安装排查清单。
# ---------- 后台鉴权·机器密钥获取 ----------
# 后台已开启访问鉴权(src/lib/auth.ts): 管理 API 需会话 cookie 或 x-admin-key 机器密钥头。
# 优先经容器直读 Setting.admin_machine_key(与 entrypoint/docker/admin-key.mjs 同一单一事实源);
# 容器不可用(本机 dev 模式)时置空 —— 依赖用户浏览器会话, 401 时给出明确提示。
fetch_machine_key() {
  local key=""
  local pdir="${PROJECT_DIR:-$PWD}"
  if command -v docker >/dev/null 2>&1; then
    key=$(docker compose -f "${pdir}/docker-compose.yml" -p "$(basename "$pdir")" exec -T novel-system node /app/docker/admin-key.mjs 2>/dev/null \
      || docker exec novel-system node /app/docker/admin-key.mjs 2>/dev/null \
      || true)
  fi
  # 只留 64 位十六进制行, 防容器日志混入(POSIX grep, 不依赖 rg)
  key=$(printf '%s\n' "$key" | tr -d '\r' | grep -Eo '^[0-9a-f]{64}$' | head -1 || true)
  printf '%s' "$key"
}

if [ "$EXPORT_RULES_ONLY" = "1" ]; then
  trap - EXIT
  # 不传 filename 时: info/ok/warn 已在脚本早期统一改走 stderr(见上方函数重定向),
  # stdout 严格只剩 JSON(便于管道消费: bash install.sh --export-rules | jq .)
  info "heis 规则导出 (project: ${PROJECT_DIR}, port: ${HOST_PORT})"
  if ! command -v curl >/dev/null 2>&1; then
    err "需要 curl(用于调用 heis API); 请安装后重试"
    exit 1
  fi
  MACHINE_KEY=$(fetch_machine_key)
  [ -n "$MACHINE_KEY" ] && info "已取得机器密钥 (x-admin-key 豁免通道)" || info "未取得机器密钥(非容器部署/未运行) —— 若服务已开启鉴权将依赖浏览器会话"
  MK_HEADER=()
  [ -n "$MACHINE_KEY" ] && MK_HEADER=(-H "x-admin-key: ${MACHINE_KEY}")
  EXPORT_TMP="/tmp/heis-export-rules.$$"
  EXPORT_HTTP_CODE=$(curl -s -o "$EXPORT_TMP" -w '%{http_code}' --max-time 30 \
    ${MK_HEADER[@]+"${MK_HEADER[@]}"} \
    "http://localhost:${HOST_PORT}/api/admin/rules?full=1" 2>/dev/null || echo "000")
  if [ "$EXPORT_HTTP_CODE" != "200" ]; then
    err "获取规则失败: HTTP ${EXPORT_HTTP_CODE}"
    [ "$EXPORT_HTTP_CODE" = "401" ] && err "后台已开启访问鉴权且未取得机器密钥 —— 请确认容器正在运行(docker compose ps)后重试"
    err "请确认 heis 服务正在运行(http://localhost:${HOST_PORT}/ 可达)"
    rm -f "$EXPORT_TMP" 2>/dev/null
    exit 1
  fi
  EXPORT_BODY=$(cat "$EXPORT_TMP" 2>/dev/null || echo "")
  rm -f "$EXPORT_TMP" 2>/dev/null
  if [ -z "$EXPORT_BODY" ]; then
    err "API 返回空响应"
    exit 1
  fi
  # 提取 data 字段并美化输出(python3 优先; 缺失则原样输出 envelope)
  EXPORT_DATA="$EXPORT_BODY"
  EXPORT_COUNT="?"
  if command -v python3 >/dev/null 2>&1; then
    EXPORT_DATA=$(printf '%s' "$EXPORT_BODY" | python3 -c '
import json, sys
try:
    o = json.load(sys.stdin)
    d = o.get("data") if isinstance(o, dict) else o
    print(json.dumps(d, ensure_ascii=False, indent=2))
except Exception:
    sys.stdout.write(sys.stdin.read())
' 2>/dev/null || printf '%s' "$EXPORT_BODY")
    EXPORT_COUNT=$(printf '%s' "$EXPORT_DATA" | python3 -c '
import json, sys
try:
    a = json.load(sys.stdin)
    print(len(a) if isinstance(a, list) else 0)
except Exception:
    print(0)
' 2>/dev/null || echo "?")
  fi
  if [ -n "$EXPORT_RULES_FILE" ]; then
    printf '%s\n' "$EXPORT_DATA" > "$EXPORT_RULES_FILE"
    ok "已导出 ${EXPORT_COUNT} 条规则 → ${EXPORT_RULES_FILE}"
  else
    # 不传 filename: 纯 JSON 输出到 stdout, info/ok 提示已改走 stderr 不污染
    printf '%s\n' "$EXPORT_DATA"
  fi
  exit 0
fi

# ---------- --import-rules: 从 JSON 文件导入规则(经 legado 转换器)后退出 (bd) ----------
# 用法: bash install.sh --import-rules <filename>
#   filename: legado 书源 JSON 文件路径(数组或单对象, yckceo 等格式)
# 数据流向: 读文件 → POST /api/admin/rules/import-legado {json: <内容>} → 转换 → 入库
# 与 --export-rules 非对称: import 走 legado→heis 转换器, 不消费 --export-rules 输出。
# 文件大小限 10MB(与 API 端 str(json, 10_000_000) 上限对齐); 超限提示拆分。
# JSON body 构造用 python3(优先)或 jq, 避免 shell 引号/转义难题; 两者都无则清晰报错。
# 响应解析: {ok:true, data:{imported:N, skipped:M, total:K, errors:[...]}}; 解析失败原样回显。
if [ "$IMPORT_RULES_ONLY" = "1" ]; then
  trap - EXIT
  info "heis 规则导入 (project: ${PROJECT_DIR}, port: ${HOST_PORT})"
  if [ -z "$IMPORT_RULES_FILE" ]; then
    err "用法: bash install.sh --import-rules <filename>"
    err "  filename: legado 书源 JSON 文件路径(数组或单对象)"
    exit 1
  fi
  if [ ! -f "$IMPORT_RULES_FILE" ]; then
    err "文件不存在: ${IMPORT_RULES_FILE}"
    exit 1
  fi
  if ! command -v curl >/dev/null 2>&1; then
    err "需要 curl(用于调用 heis API); 请安装后重试"
    exit 1
  fi
  # 文件大小校验(跨平台: Linux stat -c %s, macOS stat -f %z)
  IMPORT_FILE_SIZE=$(stat -c %s "$IMPORT_RULES_FILE" 2>/dev/null || stat -f %z "$IMPORT_RULES_FILE" 2>/dev/null || echo 0)
  if [ "$IMPORT_FILE_SIZE" -gt 10485760 ]; then
    err "文件过大(${IMPORT_FILE_SIZE} 字节, 上限 10MB); 请拆分后分批导入"
    exit 1
  fi
  IMPORT_BODY=$(cat "$IMPORT_RULES_FILE" 2>/dev/null || echo "")
  if [ -z "$IMPORT_BODY" ]; then
    err "文件内容为空: ${IMPORT_RULES_FILE}"
    exit 1
  fi
  info "导入文件: ${IMPORT_RULES_FILE} (${IMPORT_FILE_SIZE} 字节)"
  info "正在调用 heis API (/api/admin/rules/import-legado)..."
  # 构造 JSON body: {"json": "<文件内容>"} — 文件内容需 JSON 字符串转义
  IMPORT_REQ=""
  if command -v python3 >/dev/null 2>&1; then
    IMPORT_REQ=$(printf '%s' "$IMPORT_BODY" | python3 -c '
import json, sys
print(json.dumps({"json": sys.stdin.read()}, ensure_ascii=False))
' 2>/dev/null || echo "")
  elif command -v jq >/dev/null 2>&1; then
    IMPORT_REQ=$(printf '%s' "$IMPORT_BODY" | jq -Rs '{json: .}' 2>/dev/null || echo "")
  else
    err "需要 python3 或 jq(用于 JSON 转义); 请安装后重试"
    exit 1
  fi
  if [ -z "$IMPORT_REQ" ]; then
    err "构造请求体失败(JSON 转义); 请检查文件内容是否合法"
    exit 1
  fi
  IMPORT_TMP="/tmp/heis-import-rules.$$"
  IMPORT_MK=$(fetch_machine_key)
  IMPORT_MK_HEADER=()
  [ -n "$IMPORT_MK" ] && IMPORT_MK_HEADER=(-H "x-admin-key: ${IMPORT_MK}")
  IMPORT_HTTP_CODE=$(printf '%s' "$IMPORT_REQ" | curl -s -o "$IMPORT_TMP" -w '%{http_code}' \
    --max-time 120 \
    -H 'Content-Type: application/json' \
    ${IMPORT_MK_HEADER[@]+"${IMPORT_MK_HEADER[@]}"} \
    -X POST \
    --data-binary @- \
    "http://localhost:${HOST_PORT}/api/admin/rules/import-legado" 2>/dev/null || echo "000")
  IMPORT_RESP=$(cat "$IMPORT_TMP" 2>/dev/null || echo "")
  rm -f "$IMPORT_TMP" 2>/dev/null
  if [ "$IMPORT_HTTP_CODE" != "200" ]; then
    err "导入失败: HTTP ${IMPORT_HTTP_CODE}"
    [ "$IMPORT_HTTP_CODE" = "401" ] && err "后台已开启访问鉴权且未取得机器密钥 —— 请确认容器正在运行(docker compose ps)后重试"
    err "请确认 heis 服务正在运行(http://localhost:${HOST_PORT}/ 可达)"
    [ -n "$IMPORT_RESP" ] && err "响应: $(printf '%s' "$IMPORT_RESP" | head -c 500)"
    exit 1
  fi
  info "═══════════════════════════════════════════════"
  if command -v python3 >/dev/null 2>&1; then
    printf '%s' "$IMPORT_RESP" | python3 -c '
import json, sys
try:
    o = json.load(sys.stdin)
    d = o.get("data") if isinstance(o, dict) else None
    if isinstance(d, dict):
        print("  导入成功: {} 条".format(d.get("imported", 0)))
        print("  跳过:     {} 条".format(d.get("skipped", 0)))
        print("  总数:     {} 条".format(d.get("total", 0)))
        errs = d.get("errors") or []
        if errs:
            print("  错误明细(最多 20 条):")
            for e in errs:
                print("    - " + str(e))
    else:
        print("  响应: " + json.dumps(o, ensure_ascii=False)[:500])
except Exception as ex:
    print("  解析响应失败: " + str(ex))
' 2>/dev/null || info "  响应: $(printf '%s' "$IMPORT_RESP" | head -c 500)"
  else
    info "  响应: $(printf '%s' "$IMPORT_RESP" | head -c 500)"
  fi
  info "═══════════════════════════════════════════════"
  ok "规则导入完成"
  exit 0
fi

# ---------- --upgrade-config: 配置迁移检查, 必要时修复 后退出 ----------
if [ "$UPGRADE_CONFIG_ONLY" = "1" ]; then
  info "配置迁移检查..."
  UC_PASS=0; UC_FIX=0

  # 1. .env 文件 + DATABASE_URL
  if [ -f ".env" ]; then
    if grep -q "^DATABASE_URL=" .env 2>/dev/null; then
      info "[✓] .env: DATABASE_URL 已设置 ($(grep '^DATABASE_URL=' .env | head -n1 | sed 's/DATABASE_URL=//'))"
      UC_PASS=$((UC_PASS + 1))
    else
      warn "[!] .env: 缺少 DATABASE_URL, 从 .env.example 创建"
      if [ -f ".env.example" ]; then
        cp .env.example .env
        UC_FIX=$((UC_FIX + 1))
        info "    已从 .env.example 创建 .env"
      else
        err "[✗] .env.example 不存在, 无法创建 .env"
        exit 1
      fi
    fi
  else
    warn "[!] .env: 不存在, 从 .env.example 创建"
    if [ -f ".env.example" ]; then
      cp .env.example .env
      UC_FIX=$((UC_FIX + 1))
      info "    已创建 .env (DATABASE_URL=file:./db/custom.db)"
    else
      err "[✗] .env.example 不存在"
      exit 1
    fi
  fi

  # 2. .heis-installed-version 标记
  if [ -f ".heis-installed-version" ]; then
    info "[✓] .heis-installed-version: $(cat .heis-installed-version 2>/dev/null | head -n1)"
    UC_PASS=$((UC_PASS + 1))
  else
    warn "[!] .heis-installed-version: 不存在 (首次安装或已 --reset, 安装完成后自动创建)"
  fi

  # 3. DB schema hash 一致性
  if [ -f "db/.schema-hash" ] && [ -f "prisma/schema.prisma" ]; then
    UC_CURRENT_HASH=""
    if command -v sha256sum >/dev/null 2>&1; then
      UC_CURRENT_HASH=$(sha256sum prisma/schema.prisma | awk '{print $1}')
    elif command -v md5sum >/dev/null 2>&1; then
      UC_CURRENT_HASH=$(md5sum prisma/schema.prisma | awk '{print $1}')
    fi
    UC_STORED_HASH=$(cat db/.schema-hash 2>/dev/null | head -n1)
    if [ -n "$UC_CURRENT_HASH" ] && [ "$UC_CURRENT_HASH" = "$UC_STORED_HASH" ]; then
      info "[✓] DB schema: 最新 (hash 匹配)"
      UC_PASS=$((UC_PASS + 1))
    else
      warn "[!] DB schema: hash 不匹配, 建议运行 bun run db:push 同步"
      UC_FIX=$((UC_FIX + 1))
    fi
  else
    warn "[!] DB schema: 无 hash 标记 (下次容器启动会自动 prisma db push)"
  fi

  # 4. db/custom.db 存在性
  if [ -f "db/custom.db" ]; then
    info "[✓] 数据库文件: db/custom.db ($(du -sh db/custom.db 2>/dev/null | awk '{print $1}'))"
    UC_PASS=$((UC_PASS + 1))
  else
    warn "[!] 数据库文件: 不存在 (运行 bash install.sh 初始化)"
  fi

  info "═══════════════════════════════════════════════"
  if [ "$UC_FIX" -gt 0 ]; then
    ok "配置迁移完成: ${UC_PASS} 项通过, ${UC_FIX} 项修复"
  else
    ok "配置已是最新格式, 无需迁移 (${UC_PASS} 项通过)"
  fi
  exit 0
fi

# ---------- --rollback: 列出 db 备份, 选一份回滚(停容器→恢复→重启) 后退出 ----------
if [ "$ROLLBACK_ONLY" = "1" ]; then
  # 收集备份(按目录名降序, 即时间最新在前)
  ROLLBACK_LIST=$(ls -1d db.bak.* 2>/dev/null | sort -r || true)
  if [ -z "$ROLLBACK_LIST" ]; then
    trap - EXIT  # 无备份属用户环境问题, 不触发安装失败排查清单
    err "未找到 db 备份 (db.bak.* 目录) — 无法回滚"
    err "  备份在每次升级时自动生成(NO_BACKUP=0 默认); 也可见 DEPLOY.md 手动备份方法"
    exit 1
  fi

  info "可用备份(按时间降序):"
  BACKUP_ARRAY=()
  i=0
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    i=$((i + 1))
    BACKUP_ARRAY+=("$line")
    info "  ${i}) ${line}"
  done <<< "$ROLLBACK_LIST"

  # 询问用户选一份(回车默认 = 最新即 1)
  PICK=""
  if [ "$INTERACTIVE" -eq 1 ]; then
    read -r -p "$(printf '%s' "${C_Y}[询问]${C_0} 选择要回滚的备份编号 (回车=最新即 1): ")" PICK || PICK="1"
  else
    warn "非交互模式, 自动选择最新备份"
    PICK="1"
  fi
  # 校验编号(空 → 1, 非数字/越界 → 报错)
  if [ -z "$PICK" ]; then
    PICK="1"
  elif ! [[ "$PICK" =~ ^[0-9]+$ ]] || [ "$PICK" -lt 1 ] || [ "$PICK" -gt "${#BACKUP_ARRAY[@]}" ]; then
    trap - EXIT
    err "无效编号: ${PICK} (可选 1~${#BACKUP_ARRAY[@]})"
    exit 1
  fi
  CHOSEN="${BACKUP_ARRAY[$((PICK - 1))]}"
  info "将回滚到: ${CHOSEN}"

  # 停容器(Docker 不可用则跳过)
  ROLLBACK_DOCKER=()
  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      ROLLBACK_DOCKER=(docker)
    elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      ROLLBACK_DOCKER=($SUDO docker)
    fi
  fi
  if [ "${#ROLLBACK_DOCKER[@]}" -gt 0 ] && "${ROLLBACK_DOCKER[@]}" compose version >/dev/null 2>&1; then
    info "停止容器..."
    "${ROLLBACK_DOCKER[@]}" compose down 2>/dev/null || warn "compose down 失败, 继续(将仅恢复 db)"
  else
    warn "Docker / Compose 不可用, 跳过容器停止/启动(仅恢复 db 目录)"
  fi

  # 恢复 db (先备份当前 db 作安全网, 再 rm -rf && cp -r)
  if [ -d "db" ]; then
    SAFETY="db.bak.pre-rollback.$(date +%F-%H%M%S)"
    info "先备份当前 db → ${SAFETY} (回滚前的安全网)"
    cp -r db "$SAFETY" || warn "安全网备份失败, 继续回滚(请确认当前 db 可丢弃)"
  fi
  info "恢复 db 从 ${CHOSEN} ..."
  if ! rm -rf db || ! cp -r "$CHOSEN" db; then
    trap - EXIT
    err "恢复失败 — rm/cp 命令异常。当前 db 可能已被删除"
    err "  可手动从 ${CHOSEN} 复制回去: cp -r ${CHOSEN} db"
    exit 1
  fi
  if [ ! -d "db" ] || [ ! -f "db/custom.db" ]; then
    trap - EXIT
    err "恢复失败 — db 目录或 custom.db 缺失"
    err "  可手动: cp -r ${CHOSEN} db && docker compose up -d"
    exit 1
  fi
  ok "db 已恢复"

  # 启动容器(不带 --build, 复用现有镜像)
  if [ "${#ROLLBACK_DOCKER[@]}" -gt 0 ] && "${ROLLBACK_DOCKER[@]}" compose version >/dev/null 2>&1; then
    info "启动容器(不带 --build, 复用现有镜像)..."
    "${ROLLBACK_DOCKER[@]}" compose up -d || warn "compose up -d 失败, 请手动: docker compose up -d"
  else
    warn "Docker Compose 不可用, 请手动启动: docker compose up -d"
  fi

  ok "✅ 已回滚到 ${CHOSEN} (数据库已恢复, 容器已重启)"
  exit 0
fi

# ---------- --backup: 手动备份 db + data, 保留最近 5 份, 后退出 ----------
# 与升级前自动备份不同: --backup 是显式手动备份, 同时备份 data/ (自动备份仅 db/);
# 备份命名 db.bak.<ts> 与 data.bak.<ts> (同时间戳, 便于 --restore 配对恢复);
# 保留策略: db/data 各保留最近 5 份(降序后 tail -n +6 删除), 比自动备份(3 份)更宽松。
if [ "$BACKUP_ONLY" = "1" ]; then
  info "🔄 手动备份 db + data ..."
  # 停容器(Docker 不可用则跳过, 仅做文件备份)
  BACKUP_DOCKER=()
  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      BACKUP_DOCKER=(docker)
    elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      BACKUP_DOCKER=($SUDO docker)
    fi
  fi
  if [ "${#BACKUP_DOCKER[@]}" -gt 0 ] && "${BACKUP_DOCKER[@]}" compose version >/dev/null 2>&1; then
    info "停止容器 (docker compose down, 确保 SQLite 落盘一致)..."
    "${BACKUP_DOCKER[@]}" compose down 2>/dev/null || warn "compose down 失败, 继续备份(数据仍在)"
  else
    warn "Docker / Compose 不可用, 跳过容器停止(仅做文件备份)"
  fi

  BACKUP_TS=$(date +%F-%H%M%S)
  DB_BAK="db.bak.${BACKUP_TS}"
  DATA_BAK="data.bak.${BACKUP_TS}"

  # 备份 db(目录不存在 → warn, 不阻断 — 容许空库首次备份)
  if [ -d "db" ]; then
    info "备份 db → ${DB_BAK}"
    if cp -r db "$DB_BAK"; then
      ok "db 备份完成: ${DB_BAK}"
    else
      trap - EXIT
      err "db 备份失败 (cp -r db ${DB_BAK})"
      exit 1
    fi
  else
    warn "db 目录不存在(尚未初始化数据库), 跳过 db 备份"
  fi

  # 备份 data(目录不存在 → 提示, 不阻断)
  DATA_BAK_MADE=""
  if [ -d "data" ]; then
    info "备份 data → ${DATA_BAK}"
    if cp -r data "$DATA_BAK"; then
      ok "data 备份完成: ${DATA_BAK}"
      DATA_BAK_MADE=1
    else
      warn "data 备份失败 (cp -r data ${DATA_BAK}); db 备份不受影响"
    fi
  else
    info "data 目录不存在(尚无封面/下载产物), 跳过 data 备份"
  fi

  # 清理旧备份: db 与 data 各保留最近 5 份(按目录名降序后 tail -n +6 删除)
  info "清理旧备份(保留最近 5 份)..."
  prune_backups() { # prune_backups <glob> <kind>
    local glob="$1" kind="$2" old_list old
    old_list=$(ls -d $glob 2>/dev/null | sort -r | tail -n +6 || true)
    if [ -n "$old_list" ]; then
      while IFS= read -r old; do
        [ -n "$old" ] && rm -rf "$old" && info "  ${kind} 已删除: ${old}"
      done <<< "$old_list"
    fi
  }
  prune_backups "db.bak.*"   "db"
  prune_backups "data.bak.*" "data"

  trap - EXIT
  if [ -n "$DATA_BAK_MADE" ]; then
    ok "✅ 已备份到 ${DB_BAK} 和 ${DATA_BAK}"
  elif [ -d "db" ]; then
    ok "✅ 已备份到 ${DB_BAK} (无 data 目录, 仅备份 db)"
  else
    ok "✅ 备份完成 (无 db/data 目录, 仅清理了旧备份)"
  fi
  exit 0
fi

# ---------- --restore: 从备份恢复 db + data, 后退出 ----------
# 与 --rollback 区别: --restore 同时恢复匹配时间戳的 data 备份, 不自动启动容器;
# --rollback 仅恢复 db 且自动重启容器(默认即最新备份); 两者均保留以兼容旧用法。
if [ "$RESTORE_ONLY" = "1" ]; then
  # 收集备份(按目录名降序, 即时间最新在前)
  RESTORE_LIST=$(ls -1d db.bak.* 2>/dev/null | sort -r || true)
  if [ -z "$RESTORE_LIST" ]; then
    trap - EXIT
    err "未找到 db 备份 (db.bak.* 目录) — 无法恢复"
    err "  备份在每次升级时自动生成(NO_BACKUP=0 默认); 也可用 bash install.sh --backup 手动备份"
    exit 1
  fi

  info "可用备份(按时间降序):"
  RESTORE_ARRAY=()
  i=0
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    i=$((i + 1))
    RESTORE_ARRAY+=("$line")
    # 标记是否同时间戳的 data 备份存在(便于用户挑选)
    _ts="${line#db.bak.}"
    if [ -d "data.bak.${_ts}" ]; then
      info "  ${i}) ${line}  (含 data 备份 data.bak.${_ts})"
    else
      info "  ${i}) ${line}"
    fi
  done <<< "$RESTORE_LIST"

  # 询问用户选一份(回车默认 = 最新即 1)
  PICK=""
  if [ "$INTERACTIVE" -eq 1 ]; then
    read -r -p "$(printf '%s' "${C_Y}[询问]${C_0} 选择要恢复的备份编号 (回车=最新即 1): ")" PICK || PICK="1"
  else
    warn "非交互模式, 自动选择最新备份"
    PICK="1"
  fi
  # 校验编号(空 → 1, 非数字/越界 → 报错)
  if [ -z "$PICK" ]; then
    PICK="1"
  elif ! [[ "$PICK" =~ ^[0-9]+$ ]] || [ "$PICK" -lt 1 ] || [ "$PICK" -gt "${#RESTORE_ARRAY[@]}" ]; then
    trap - EXIT
    err "无效编号: ${PICK} (可选 1~${#RESTORE_ARRAY[@]})"
    exit 1
  fi
  CHOSEN="${RESTORE_ARRAY[$((PICK - 1))]}"
  info "将恢复: ${CHOSEN}"

  # 停容器(Docker 不可用则跳过)
  RESTORE_DOCKER=()
  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      RESTORE_DOCKER=(docker)
    elif [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
      RESTORE_DOCKER=($SUDO docker)
    fi
  fi
  if [ "${#RESTORE_DOCKER[@]}" -gt 0 ] && "${RESTORE_DOCKER[@]}" compose version >/dev/null 2>&1; then
    info "停止容器..."
    "${RESTORE_DOCKER[@]}" compose down 2>/dev/null || warn "compose down 失败, 继续(将仅恢复文件)"
  else
    warn "Docker / Compose 不可用, 跳过容器停止(仅恢复文件)"
  fi

  # 安全网备份当前 db(万一恢复出错可从安全网再恢复)
  if [ -d "db" ]; then
    SAFETY="db.bak.pre-restore.$(date +%F-%H%M%S)"
    info "先备份当前 db → ${SAFETY} (恢复前的安全网)"
    cp -r db "$SAFETY" || warn "安全网备份失败, 继续恢复(请确认当前 db 可丢弃)"
  fi

  # 恢复 db
  info "恢复 db 从 ${CHOSEN} ..."
  if ! rm -rf db || ! cp -r "$CHOSEN" db; then
    trap - EXIT
    err "恢复失败 — rm/cp 命令异常。当前 db 可能已被删除"
    err "  可手动从 ${CHOSEN} 复制回去: cp -r ${CHOSEN} db"
    exit 1
  fi
  if [ ! -d "db" ]; then
    trap - EXIT
    err "恢复失败 — db 目录缺失"
    err "  可手动: cp -r ${CHOSEN} db"
    exit 1
  fi
  ok "db 已恢复"

  # 同时恢复匹配时间戳的 data 备份(若存在)
  # 从 db 备份名 db.bak.<ts> 推导 data 备份名 data.bak.<ts>
  TS_SUFFIX="${CHOSEN#db.bak.}"
  DATA_CHOSEN="data.bak.${TS_SUFFIX}"
  if [ -d "$DATA_CHOSEN" ]; then
    info "发现匹配的 data 备份: ${DATA_CHOSEN}, 同时恢复..."
    if [ -d "data" ]; then
      rm -rf data || warn "rm -rf data 失败, 继续覆盖"
    fi
    if cp -r "$DATA_CHOSEN" data; then
      ok "data 已恢复: ${DATA_CHOSEN}"
    else
      warn "data 恢复失败 (db 已恢复, 不影响主流程)"
    fi
  else
    info "未发现匹配时间戳的 data 备份(${DATA_CHOSEN}), 跳过 data 恢复"
  fi

  trap - EXIT
  ok "✅ 已从 ${CHOSEN} 恢复, 启动容器: bash install.sh --no-rebuild"
  exit 0
fi

# ---------- --update: git pull --ff-only 后继续走正常安装流程 ----------
if [ "$DO_UPDATE" = "1" ]; then
  info "🔄 检查更新..."
  if ! command -v git >/dev/null 2>&1; then
    warn "git 不可用, 跳过 git pull(继续走正常安装流程, 不会更新代码)"
  elif [ ! -d "${PROJECT_DIR}/.git" ]; then
    warn "${PROJECT_DIR} 不是 git 仓库(可能压缩包解压部署), 跳过 git pull"
    warn "  如需更新, 请重新拉取/解压最新代码后 bash install.sh"
  else
    UPDATE_OLD=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
    if git -C "$PROJECT_DIR" pull --ff-only 2>/dev/null; then
      UPDATE_NEW=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
      if [ "$UPDATE_OLD" = "$UPDATE_NEW" ]; then
        info "已是最新 (${UPDATE_NEW})"
      else
        ok "有更新, 已拉取: ${UPDATE_OLD} → ${UPDATE_NEW}"
      fi
    else
      warn "git pull --ff-only 失败(可能有本地修改或需合并); 用现有代码继续"
      warn "  如需强制更新: cd ${PROJECT_DIR} && git stash 后再 bash install.sh --update"
    fi
  fi
fi

# ============================================================
# 步骤 1: 检测/安装 Docker (多源自动切换)
# ============================================================
OS="$(uname -s)"

# (PKG/REPO_ID/CODENAME 探测已前移到步骤 0 之前 — xx 轮, 供 ensure_git 复用)

ensure_fetcher() { # 确保 curl/wget 存在(apt 系补装 curl 时顺带 gnupg/certificates; gpg 缺失的完整降级链在 setup_docker_repo_apt 内)
  if command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1; then
    return 0
  fi
  if [ "$PKG" = "apt" ]; then
    info "缺少 curl/wget, 先用 apt 安装 curl..."
    export DEBIAN_FRONTEND=noninteractive
    $SUDO apt-get update -y && $SUDO apt-get install -y curl ca-certificates gnupg
  else
    err "系统缺少 curl/wget, 无法自动安装 Docker; 请先手动安装 curl 后重跑本脚本"
    return 1
  fi
}

setup_docker_repo_apt() { # setup_docker_repo_apt <镜像站base>  例 https://mirrors.aliyun.com/docker-ce
  local base="$1"
  info "配置 Docker CE 软件源(${base}, 发行版 ${REPO_ID} ${CODENAME})..."
  $SUDO install -m 0755 -d /etc/apt/keyrings
  # gpg 依赖三层降级(yy 轮): Debian trixie/Ubuntu 最小化系统常缺 gpg ——
  # ① gpg 在场 → 原版 dearmor 路径; ② 缺失 → 先尽力补装 gnupg(系统源通常可用);
  # ③ 补装失败 → 改写 .asc 盔甲密钥(apt ≥ 2.4 原生支持 signed-by .asc, 无需 gpg)
  local keyfile="/etc/apt/keyrings/docker.gpg"
  if ! command -v gpg >/dev/null 2>&1; then
    warn "未检测到 gpg, 尝试自动补装 gnupg..."
    export DEBIAN_FRONTEND=noninteractive
    $SUDO apt-get install -y gnupg >/dev/null 2>&1 \
      || { $SUDO apt-get update -y >/dev/null 2>&1 || true; $SUDO apt-get install -y gnupg >/dev/null 2>&1 || true; }
    if command -v gpg >/dev/null 2>&1; then
      ok "gpg 已就绪"
    else
      warn "gpg 暂不可用, 改用免 gpg 的 .asc 密钥方式(apt 2.4+ 支持; 若后续 apt 报 is not signed, 手动 apt install -y gnupg 后重跑)"
      keyfile="/etc/apt/keyrings/docker.asc"
      curl -fsSL --connect-timeout 10 "${base}/linux/${REPO_ID}/gpg" | $SUDO tee "$keyfile" >/dev/null
    fi
  fi
  if [ "$keyfile" = "/etc/apt/keyrings/docker.gpg" ]; then
    curl -fsSL --connect-timeout 10 "${base}/linux/${REPO_ID}/gpg" \
      | $SUDO gpg --dearmor --yes -o "$keyfile"
  fi
  echo "deb [signed-by=${keyfile}] ${base}/linux/${REPO_ID} ${CODENAME} stable" \
    | $SUDO tee /etc/apt/sources.list.d/docker.list >/dev/null
  export DEBIAN_FRONTEND=noninteractive
  $SUDO apt-get update -y
  $SUDO apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

setup_docker_repo_rhel() { # setup_docker_repo_rhel <镜像站base>
  local base="$1"
  info "配置 Docker CE 软件源(${base}, ${PKG})..."
  $SUDO curl -fsSL --connect-timeout 10 -o /etc/yum.repos.d/docker-ce.repo "${base}/linux/centos/docker-ce.repo"
  $SUDO sed -i "s#download.docker.com#${base#https://}#g" /etc/yum.repos.d/docker-ce.repo
  $SUDO "$PKG" makecache >/dev/null 2>&1 || true
  $SUDO "$PKG" install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

install_docker_linux() {
  ensure_fetcher
  # ── 候选源探测: 官方脚本 → 阿里云 → 清华 → 中科大(每个 4 秒内快速失败) ──
  info "正在探测可用的 Docker 安装源(官方与国内镜像站)..."
  if probe_url "$GET_DOCKER_URL" 4; then
    info "将使用 Docker 官方安装脚本 (${GET_DOCKER_URL}) 自动安装 Docker..."
    if [ -n "$SUDO" ]; then
      if command -v curl >/dev/null 2>&1; then curl -fsSL --connect-timeout 10 "$GET_DOCKER_URL" | $SUDO sh
      else wget -qO- -T 15 "$GET_DOCKER_URL" | $SUDO sh; fi
    else
      if command -v curl >/dev/null 2>&1; then curl -fsSL --connect-timeout 10 "$GET_DOCKER_URL" | sh
      else wget -qO- -T 15 "$GET_DOCKER_URL" | sh; fi
    fi
  else
    warn "Docker 官方源不可达(国内网络常见), 自动切换国内镜像站安装..."
    local base installed=1
    for base in "${DOCKER_CE_MIRRORS[@]}"; do
      local probe_ok=""
      case "$PKG" in
        apt)
          [ -n "$REPO_ID" ] && [ -n "$CODENAME" ] || continue
          probe_url "${base}/linux/${REPO_ID}/dists/${CODENAME}/Release" 4 && probe_ok=1
          ;;
        dnf|yum)
          probe_url "${base}/linux/centos/docker-ce.repo" 4 && probe_ok=1
          ;;
        *)
          ;;
      esac
      if [ -n "$probe_ok" ]; then
        case "$PKG" in
          apt)      setup_docker_repo_apt "$base"  && installed=0 ;;
          dnf|yum)  setup_docker_repo_rhel "$base" && installed=0 ;;
        esac
        [ "$installed" -eq 0 ] && break
      else
        warn "镜像站不可达或不含当前发行版: ${base}"
      fi
    done
    if [ "$installed" -ne 0 ]; then
      err "所有安装源均不可达。请手动安装 Docker 后重跑本脚本:"
      err "  1) 阿里云镜像安装指引: https://developer.aliyun.com/mirror/docker-ce"
      err "  2) 或配置代理后重跑:   curl -fsSL ${GET_DOCKER_URL} | sudo sh"
      err "  3) macOS/Windows: 安装 Docker Desktop 后重跑"
      err "  4) 日志若见 gpg: command not found → 先手动 apt install -y gnupg 后重跑(新版脚本已可自愈)"
      return 1
    fi
  fi
  # 有 systemd 就顺手设开机自启
  if command -v systemctl >/dev/null 2>&1; then
    $SUDO systemctl enable --now docker >/dev/null 2>&1 || warn "未能自动启动 docker 服务, 请手动: sudo systemctl start docker"
  fi
  ok "Docker 安装完成"
}

if command -v docker >/dev/null 2>&1; then
  ok "检测到 Docker: $(docker --version)"
else
  warn "未检测到 Docker"
  case "$OS" in
    Linux)
      if ask_yes_no "是否现在自动安装 Docker (Ubuntu/Debian/CentOS 等主流发行版适用, 国内网络自动切镜像站)?"; then
        install_docker_linux
      else
        err "已跳过自动安装。请手动安装 Docker 后重跑本脚本:"
        err "  Ubuntu/Debian 一键官方脚本: curl -fsSL ${GET_DOCKER_URL} | sudo sh"
        err "  国内网络(官方源不通): 参见 https://developer.aliyun.com/mirror/docker-ce"
        exit 1
      fi
      ;;
    Darwin)
      err "macOS 请先安装 Docker Desktop 后重跑本脚本:"
      err "  1) 官网下载: https://www.docker.com/products/docker-desktop/"
      err "  2) 或 Homebrew: brew install --cask docker"
      err "  3) 安装后启动 Docker Desktop, 等右上角鲸鱼图标就绪, 再运行 bash install.sh"
      exit 1
      ;;
    *)
      err "当前系统 ${OS} 无自动安装方案, 请参考 https://docs.docker.com/get-docker/ 手动安装后重跑"
      exit 1
      ;;
  esac
fi

# Docker 守护进程可用性 + 权限自适应(非 root 且未入 docker 组 → 走 sudo)
DOCKER=(docker)
if ! docker info >/dev/null 2>&1; then
  if [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then
    DOCKER=($SUDO docker)
    warn "当前用户无权直接访问 Docker, 后续命令将通过 sudo 执行"
    warn "(可选) 免 sudo: sudo usermod -aG docker \"\$USER\" 然后重新登录"
  else
    err "Docker 守护进程未运行或不可用。请先启动:"
    err "  Linux:   sudo systemctl start docker   (macOS: 打开 Docker Desktop)"
    exit 1
  fi
fi

# ============================================================
# 步骤 1.5: 国内网络自适应(镜像加速器 + 构建源切换)
# ============================================================
MIRROR_INFO=""
CN_MODE=0                 # 国内模式标记(预拉兜底判定用; USE_CN_MIRROR=1 或探测判定均为 1)

# 加速器生效自检(vv 收官轮): daemon 真加载了 daemon.json 的 registry-mirrors 时
# docker info 才会输出 "Registry Mirrors:" 段; 未输出=写盘未生效(重启失败/JSON 非法等)
verify_mirrors_active() {
  if "${DOCKER[@]}" info 2>/dev/null | grep -qi 'Registry Mirrors'; then
    ok "加速器已生效(docker info 可见 Registry Mirrors)"
  else
    warn "docker info 未显示 Registry Mirrors, daemon.json 加速器可能未生效(重启失败或 JSON 非法);"
    warn "  不影响基础镜像拉取(已直指镜像站), 如需 docker pull 也走加速请手动检查 daemon.json"
  fi
}

configure_registry_mirrors() {
  if [ "$SKIP_REGISTRY_MIRROR" = "1" ]; then
    info "SKIP_REGISTRY_MIRROR=1, 跳过 Docker Hub 镜像加速器配置"
    return 0
  fi
  if [ "$OS" != "Linux" ]; then
    warn "非 Linux 环境, 跳过加速器配置(Docker Desktop 请在其设置界面添加 registry-mirrors)"
    return 0
  fi
  local -a MIRRORS=() USER_MIRRORS=()
  local m
  if [ -n "$REGISTRY_MIRRORS" ]; then
    IFS=',' read -ra USER_MIRRORS <<< "$REGISTRY_MIRRORS"
    # 修剪空白/空项(如 "a,,b" 或 "a, b"); 全空回落默认清单
    # (防 first 为空 → grep -qF "" 对任意文件恒真 → 误判已配置而跳过真实写入)
    for m in "${USER_MIRRORS[@]+"${USER_MIRRORS[@]}"}"; do
      m="$(printf '%s' "$m" | tr -d '[:space:]')"
      if [ -n "$m" ]; then MIRRORS+=("$m"); fi
    done
    if [ "${#MIRRORS[@]}" -eq 0 ]; then
      warn "REGISTRY_MIRRORS 未含有效地址, 回落默认加速器清单"
      MIRRORS=("${REGISTRY_MIRROR_DEFAULTS[@]}")
    fi
  else
    MIRRORS=("${REGISTRY_MIRROR_DEFAULTS[@]}")
  fi
  local first="${MIRRORS[0]}"
  if [ -f /etc/docker/daemon.json ] && grep -qF "$first" /etc/docker/daemon.json 2>/dev/null; then
    ok "Docker Hub 镜像加速器已配置(${first}), 跳过"
    MIRROR_INFO="$first"
    verify_mirrors_active
    return 0
  fi
  local merged=0
  if command -v python3 >/dev/null 2>&1; then
    # 合并写入(保留 daemon.json 已有配置, 不覆盖用户自定义项)
    if $SUDO python3 - "${MIRRORS[@]}" <<'PYEOF'
import json, sys
p = "/etc/docker/daemon.json"
mirrors = [m.strip() for m in sys.argv[1:] if m.strip()]
try:
    with open(p) as f:
        cfg = json.load(f)
except Exception:
    cfg = {}
old = cfg.get("registry-mirrors") or []
merged = mirrors + [m for m in old if m not in mirrors]
cfg["registry-mirrors"] = merged
with open(p, "w") as f:
    json.dump(cfg, f, indent=2, ensure_ascii=False)
print("registry-mirrors =", merged)
PYEOF
    then merged=1; else warn "daemon.json 写入失败(权限/只读盘?), 跳过加速器配置(不影响基础镜像拉取: 已直指镜像站)"; fi
  elif [ ! -s /etc/docker/daemon.json ]; then
    # 无 python3 且无既有配置: 直接写最小 JSON
    # (vv 收官轮修复: 原 IFS='","' 拼接实际以 IFS 首字符 '"' 连接, 产出
    #  ["https://a"https://b"] 非法 JSON → daemon 可能拒启; 改为逐项补 ',' 连接)
    local joint=""
    for m in "${MIRRORS[@]}"; do joint+="${joint:+\",\"}${m}"; done
    echo "{\"registry-mirrors\":[\"${joint}\"]}" | $SUDO tee /etc/docker/daemon.json >/dev/null
    merged=1
  else
    warn "/etc/docker/daemon.json 已存在且系统无 python3, 无法安全合并, 请手动配置后重启 docker:"
    warn "  例: {\"registry-mirrors\": [\"${first}\"]}   然后: sudo systemctl restart docker"
    return 0
  fi
  if [ "$merged" -eq 1 ]; then
    MIRROR_INFO="${MIRRORS[*]}"
    ok "已写入 Docker Hub 镜像加速器(共 ${#MIRRORS[@]} 个, 首选 ${first})"
    info "重启 docker 服务使加速器生效(正在运行的容器会随之重启, 数据不受影响)..."
    if command -v systemctl >/dev/null 2>&1; then
      $SUDO systemctl daemon-reload >/dev/null 2>&1 || true
      $SUDO systemctl restart docker >/dev/null 2>&1 || $SUDO service docker restart >/dev/null 2>&1 \
        || warn "docker 重启失败, 请手动执行: sudo systemctl restart docker"
    else
      $SUDO service docker restart >/dev/null 2>&1 || warn "docker 重启失败, 请手动重启"
    fi
    if "${DOCKER[@]}" info >/dev/null 2>&1; then
      ok "docker 已带加速器重启"
      verify_mirrors_active
    else
      warn "重启后 docker 暂不可用, 请检查: sudo systemctl status docker"
    fi
  fi
}

detect_cn_network() { # 0=判定国内(或不可达走稳妥路线)
  if [ -n "$USE_CN_MIRROR" ]; then
    [ "$USE_CN_MIRROR" = "1" ]
    return
  fi
  # 二次探测: 避免 docker 通但 google 不通(受限代理) 或 docker 不通但 google 通(海外临时抖动) 误判
  if probe_url "$GET_DOCKER_URL" 3; then
    # 官方源可达, 再二次确认 google 是否也通(避免海外代理仅放行 docker 误判为海外)
    if probe_url "https://www.google.com/generate_204" 3; then
      return 1   # 双通 → 真海外全互联网
    fi
    return 0     # docker 通 google 不通 → 受限网络, 按国内处理
  fi
  # 官方源不通, 再探 google 排除海外临时网络抖动
  if probe_url "https://www.google.com/generate_204" 3; then
    return 1   # docker 不通但 google 通 → 海外网络抖动, 不进 CN 模式
  fi
  return 0     # 双不通 → 真国内
}

# ---------- 基础镜像预拉兜底(vv 收官轮) ----------
# 为何预拉: ①构建期 BuildKit 拉取失败时错误深埋 build 输出, 预拉把失败提前暴露并给中文提示
#           ②/v2/ 探活通 ≠ manifest 代理真通(实测存在此形态), 预拉失败自动换站重试并反写
#             BUN_IMAGE/NODE_IMAGE(拉成功的站=构建用站, 经 BUILD_ENV/sudo env 透传 compose)
#           ③预拉成功即入本地存储, 构建期 BuildKit 对 FROM 直接命中本地缓存零网络
# 仅预拉默认构建必需的 BUN_IMAGE/NODE_IMAGE 两个; PYTHON_IMAGE 属可选 scrapling 桥
# (--profile stealthy 才构建), 保持构建参数注入即可, 不预拉省默认安装流量
prepull_base_images() {
  local vn img host rest cand alt switched
  for vn in BUN_IMAGE NODE_IMAGE; do
    img="${!vn}"
    if [ -z "$img" ]; then continue; fi
    if "${DOCKER[@]}" image inspect "$img" >/dev/null 2>&1; then
      info "基础镜像已在本地, 跳过预拉: ${img}"
      continue
    fi
    host="${img%%/*}"; rest="${img#*/}"
    if [ "$rest" = "$img" ]; then
      host=""                      # 无斜杠 = 官方短名(tag 冒号并非 host:port, 先行排除再 case,
    else                           # 否则 node:22.11-slim 会被 *:* 误判成镜像站前缀, 枉试换站)
      case "$host" in
        *.*|*:*) : ;;               # 含点或端口 = 镜像站 host 前缀(可换站重试)
        *) host=""; rest="$img" ;;  # 官方命名空间短名(如 oven/bun:1.3) → 无换站语义, 交由构建期拉取
      esac
    fi
    if [ -z "$host" ]; then
      info "基础镜像 ${img} 为官方名, 构建期直接拉取"
      continue
    fi
    info "预拉基础镜像: ${img} ..."
    if "${DOCKER[@]}" pull --quiet "$img" >/dev/null 2>&1; then
      ok "基础镜像预拉成功: ${img} (构建期直接命中本地)"
      continue
    fi
    warn "预拉失败(${img}), 自动尝试其他镜像站..."
    switched=""
    for cand in "${REGISTRY_HOST_CANDIDATES[@]}"; do
      if [ "$cand" = "$host" ]; then continue; fi
      alt="${cand}/${rest}"
      if "${DOCKER[@]}" pull --quiet "$alt" >/dev/null 2>&1; then
        printf -v "$vn" '%s' "$alt"
        export "$vn"
        switched=1
        ok "已换站预拉成功: ${alt} (构建将改用该站)"
        break
      fi
    done
    if [ -z "$switched" ]; then
      warn "各镜像站预拉均失败, 交由构建期继续(若仍卡在拉取, 请手动指定后重跑:"
      warn "  BUN_IMAGE=<镜像站>/oven/bun:1.3 NODE_IMAGE=<镜像站>/library/node:22.11-slim bash install.sh)"
    fi
  done
  # 兜底2: 国内模式但未探测到任何镜像站(镜像变量全空) → 用 docker pull 预拉官方名。
  # docker pull 走 daemon 的 registry-mirrors 加速, 与 BuildKit 拉取路径不同(daemon.json
  # 加速器对 BuildKit 兼容不稳正是本轮根因); 官方名镜像一旦进本地存储, 构建期 FROM 直接命中
  if [ "$CN_MODE" = "1" ] && [ -z "$BUN_IMAGE" ] && [ -z "$NODE_IMAGE" ]; then
    local canon
    for canon in oven/bun:1.3 node:22.11-slim; do
      if "${DOCKER[@]}" image inspect "$canon" >/dev/null 2>&1; then
        info "基础镜像已在本地, 跳过预拉: ${canon}"
        continue
      fi
      info "预拉基础镜像(经 daemon 加速器): ${canon} ..."
      if "${DOCKER[@]}" pull --quiet "$canon" >/dev/null 2>&1; then
        ok "基础镜像预拉成功: ${canon} (构建期直接命中本地)"
      else
        warn "预拉失败(${canon}), 构建期若仍卡在拉取, 请手动指定镜像站后重跑:"
        warn "  BUN_IMAGE=<镜像站>/oven/bun:1.3 NODE_IMAGE=<镜像站>/library/node:22.11-slim bash install.sh"
      fi
    done
  fi
  return 0
}

if detect_cn_network; then
  CN_MODE=1
  info "检测到国内网络环境(或 USE_CN_MIRROR=1): 启用国内镜像加速..."
  configure_registry_mirrors
  # 构建期依赖源: 经 compose build args 注入容器构建(空值在 Dockerfile 侧=海外默认)
  export NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
  export PIP_INDEX_URL="${PIP_INDEX_URL:-https://mirrors.aliyun.com/pypi/simple/}"
  # 注意: DEBIAN_MIRROR 只传主机名段(不带 scheme/路径) —— scrapling 镜像内 sed 以
  # "http://${DEBIAN_MIRROR}" 拼接 deb822 源, 带前缀会拼出非法 URL(vv 轮修正)
  export DEBIAN_MIRROR="${DEBIAN_MIRROR:-mirrors.aliyun.com}"
  export PLAYWRIGHT_DOWNLOAD_HOST="${PLAYWRIGHT_DOWNLOAD_HOST:-https://npmmirror.com/mirrors/playwright}"
  ok "国内构建源已启用: npm/pip/apt/playwright (USE_CN_MIRROR=0 可关闭)"
  # 基础镜像直指可达镜像站(vv 轮): BuildKit 拉取对 daemon.json 加速器兼容不稳,
  # 镜像名直指镜像站是最稳路径; 也可手动 export BUN_IMAGE/NODE_IMAGE/PYTHON_IMAGE 覆盖
  if REG_HOST="$(pick_registry_host)"; then
    export BUN_IMAGE="${BUN_IMAGE:-${REG_HOST}/oven/bun:1.3}"
    export NODE_IMAGE="${NODE_IMAGE:-${REG_HOST}/library/node:22.11-slim}"
    export PYTHON_IMAGE="${PYTHON_IMAGE:-${REG_HOST}/library/python:3.12-slim}"
    ok "基础镜像将直接从 ${REG_HOST} 拉取(构建不再触达 docker.io)"
  else
    warn "未探测到可达的镜像加速站, 基础镜像拉取将依赖 daemon.json 加速器; 若构建仍卡在拉取镜像,"
    warn "  可手动指定重跑, 例: BUN_IMAGE=docker.m.daocloud.io/oven/bun:1.3 NODE_IMAGE=docker.m.daocloud.io/library/node:22.11-slim bash install.sh"
  fi
else
  info "官方源可达, 使用海外默认配置 (USE_CN_MIRROR=1 可强制国内加速)"
  configure_registry_mirrors   # 海外网络下同样无副作用: 已配置则跳过
fi

# 基础镜像预拉兜底(国内模式/手动注入了镜像变量才非空 → 海外默认路径零操作)
prepull_base_images

# ============================================================
# 步骤 2: 检测 Docker Compose (优先 v2 插件, 兼容旧版独立命令)
# ============================================================
COMPOSE=()
if "${DOCKER[@]}" compose version >/dev/null 2>&1; then
  COMPOSE=("${DOCKER[@]}" compose)
  ok "检测到 Docker Compose v2: $("${DOCKER[@]}" compose version | head -n1)"
elif docker-compose --version >/dev/null 2>&1; then
  COMPOSE=(docker-compose)
  ok "检测到旧版 docker-compose: $(docker-compose --version)"
elif [ -n "$SUDO" ] && $SUDO docker-compose --version >/dev/null 2>&1; then
  COMPOSE=($SUDO docker-compose)
  ok "检测到旧版 docker-compose(sudo): $($SUDO docker-compose --version)"
else
  err "未检测到 Docker Compose。Docker 20.10+ 一般自带 v2 插件(docker compose), 建议:"
  err "  重新执行安装: curl -fsSL ${GET_DOCKER_URL} | sudo sh  (会补齐 compose 插件)"
  err "  国内网络: 用本脚本重跑一次即可(自动经国内镜像站安装 docker-compose-plugin)"
  exit 1
fi

# ── sudo 环境透传(vv-a 复审修复): sudo 默认 env_reset 会剥离本脚本导出(以及用户手动
# export)的构建源/基础镜像/自动填充变量 —— 当 docker 需经 sudo 访问时(非 root 且未入
# docker 组), compose 插值读不到这些变量, 国内模式注入会整体静默失效(基础镜像退回
# docker.io 官方源, 拉取再次超时)。做法: 把非空变量以 VAR=val 形式插到 sudo 与 docker
# 之间(sudo env VAR=... docker compose), 不受 sudoers 环境策略影响; root/直连路径
# (SUDO 空)export 本身已足够, 此块自动跳过。
BUILD_ENV=()
[ -n "$BUN_IMAGE" ] && BUILD_ENV+=("BUN_IMAGE=$BUN_IMAGE")
[ -n "$NODE_IMAGE" ] && BUILD_ENV+=("NODE_IMAGE=$NODE_IMAGE")
[ -n "$PYTHON_IMAGE" ] && BUILD_ENV+=("PYTHON_IMAGE=$PYTHON_IMAGE")
[ -n "$NPM_REGISTRY" ] && BUILD_ENV+=("NPM_REGISTRY=$NPM_REGISTRY")
[ -n "$PIP_INDEX_URL" ] && BUILD_ENV+=("PIP_INDEX_URL=$PIP_INDEX_URL")
[ -n "$DEBIAN_MIRROR" ] && BUILD_ENV+=("DEBIAN_MIRROR=$DEBIAN_MIRROR")
[ -n "$PLAYWRIGHT_DOWNLOAD_HOST" ] && BUILD_ENV+=("PLAYWRIGHT_DOWNLOAD_HOST=$PLAYWRIGHT_DOWNLOAD_HOST")
[ -n "$AUTO_FILL" ] && BUILD_ENV+=("AUTO_FILL=$AUTO_FILL")
[ -n "$AUTO_FILL_RULES" ] && BUILD_ENV+=("AUTO_FILL_RULES=$AUTO_FILL_RULES")
if [ "${#BUILD_ENV[@]}" -gt 0 ] && [ -n "$SUDO" ] && [ "${COMPOSE[0]}" = "$SUDO" ]; then
  COMPOSE=("$SUDO" env "${BUILD_ENV[@]}" "${COMPOSE[@]:1}")
  info "已将 ${#BUILD_ENV[@]} 个构建变量经 sudo env 透传给 compose(不受 sudo 环境重置影响)"
fi

# ============================================================
# 步骤 3: 端口占用预检(幂等: 自家旧容器在跑则照常重建)
# ============================================================
if (echo > "/dev/tcp/127.0.0.1/${HOST_PORT}") 2>/dev/null; then
  if "${DOCKER[@]}" ps --format '{{.Names}}' 2>/dev/null | grep -qx "$APP_NAME"; then
    info "检测到已有 ${APP_NAME} 容器在运行, 将自动重建(数据在 ./db ./data, 不受影响)"
  else
    err "端口 ${HOST_PORT} 已被其他程序占用。两种处理:"
    err "  A) 改端口: 编辑 docker-compose.yml, 把 ports 里 \"${HOST_PORT}:3000\" 左侧改成空闲端口(如 \"8080:3000\")"
    err "  B) 停掉占用程序后重跑本脚本 (可用: lsof -i :${HOST_PORT} 查占用)"
    exit 1
  fi
else
  info "端口 ${HOST_PORT} 空闲"
fi

# ============================================================
# 步骤 3.5: 资源预检与升级前 DB 备份
# ============================================================
# 磁盘空间预检(< 4GB 报错退出, < 8GB 警告但继续)
avail_kb=$(df -k . | awk 'NR==2{print $4}')
avail_gb=$((avail_kb / 1024 / 1024))
info "💾 可用磁盘: ${avail_gb} GB (要求 ≥ 4 GB)"
if [ "$avail_kb" -lt 4000000 ]; then
  err "可用磁盘空间不足 (${avail_gb} GB < 4 GB), 首次构建约需 4GB 磁盘; 请清理磁盘后重试"
  exit 1
fi
if [ "$avail_kb" -lt 8000000 ]; then
  warn "可用磁盘空间偏少 (${avail_gb} GB < 8 GB), 首次构建可能勉强够用, 建议预留更多空间"
fi

# 内存预检(< 2GB 报错退出, < 4GB 警告但继续; macOS 用 sysctl, Linux 用 free)
if [ "$OS" = "Darwin" ]; then
  total_mem_mb=$(sysctl -n hw.memsize 2>/dev/null | awk '{printf "%d", $1/1024/1024}')
else
  total_mem_mb=$(free -m 2>/dev/null | awk '/^Mem:/{print $2}')
fi
if [ -n "${total_mem_mb:-}" ]; then
  info "🧠 总内存: ${total_mem_mb} MB (要求 ≥ 2 GB)"
  if [ "$total_mem_mb" -lt 2000 ]; then
    err "总内存不足 (${total_mem_mb} MB < 2 GB), 首次构建会 OOM; 请升级机器或加 swap 后重试"
    exit 1
  fi
  if [ "$total_mem_mb" -lt 4000 ]; then
    warn "总内存偏少 (${total_mem_mb} MB < 4 GB), 首次构建可能 OOM, 建议加 swap 或更大机器"
  fi
else
  warn "无法检测内存大小(系统缺少 free/sysctl), 跳过预检"
fi

# 升级前 DB 备份(重跑时, 保留最近 3 份; NO_BACKUP=1 跳过)
NO_BACKUP="${NO_BACKUP:-0}"
if [ "$NO_BACKUP" = "1" ]; then
  info "NO_BACKUP=1, 跳过升级前自动备份"
elif [ -f "db/custom.db" ]; then
  BACKUP_DIR="db.bak.$(date +%F-%H%M%S)"
  info "升级前自动备份数据库 → ${BACKUP_DIR}"
  if cp -r db "$BACKUP_DIR"; then
    ok "备份完成: ${BACKUP_DIR}"
  else
    warn "备份失败, 但继续升级(数据未受影响)"
  fi
  # 清理旧备份(保留最近 3 份: 按目录名降序, 删除第 4 个起)
  old_backups=$(ls -d db.bak.* 2>/dev/null | sort -r | tail -n +4 || true)
  if [ -n "$old_backups" ]; then
    info "清理旧备份(保留最近 3 份)..."
    while IFS= read -r old; do
      [ -n "$old" ] && rm -rf "$old" && info "  已删除: ${old}"
    done <<< "$old_backups"
  fi
fi

# ============================================================
# 步骤 4: 构建并启动 (幂等: compose 会按需重建)
# ============================================================
# 升级前版本检查(9-B): 与上次安装时记录的 git HEAD 对比, 仅信息性打印, 不阻断
UPGRADE_HEAD=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
if [ -f ".heis-installed-version" ]; then
  UPGRADE_OLD=$(cat .heis-installed-version 2>/dev/null | tr -d '[:space:]' || echo "")
  if [ -n "$UPGRADE_OLD" ] && [ "$UPGRADE_OLD" != "$UPGRADE_HEAD" ]; then
    info "🔄 升级: ${UPGRADE_OLD} → ${UPGRADE_HEAD}"
  fi
fi

info "开始构建镜像 (约 3-8 分钟, 取决于网络与机器)..."
if [ "$REBUILD" = "1" ]; then
  "${COMPOSE[@]}" up -d --build
else
  info "REBUILD=0(或 --no-rebuild), 仅 docker compose up -d(不重建镜像)"
  "${COMPOSE[@]}" up -d
fi
ok "构建完成, 启动容器..."

# 升级成功后记录当前版本到 .heis-installed-version(便于下次升级时打印 diff)
echo "$UPGRADE_HEAD" > .heis-installed-version 2>/dev/null || warn "无法写入 .heis-installed-version(不影响部署)"

# ============================================================
# 步骤 5: 等待健康检查通过
# ============================================================
info "等待健康检查通过 (最长 5 分钟)..."
ELAPSED=0
STATUS="starting"
CONTAINER_STATE="starting"
while :; do
  STATUS="$("${DOCKER[@]}" inspect -f '{{.State.Health.Status}}' "$APP_NAME" 2>/dev/null || echo "unknown")"
  CONTAINER_STATE="$("${DOCKER[@]}" inspect -f '{{.State.Status}}' "$APP_NAME" 2>/dev/null || echo "unknown")"
  if [ "$STATUS" = "healthy" ]; then
    printf '\n'
    ok "服务健康检查通过!"
    break
  fi
  if [ "$STATUS" = "unhealthy" ]; then
    printf '\n'
    err "健康检查未通过(unhealthy), 最近 50 行日志如下:"
    "${DOCKER[@]}" logs --tail 50 "$APP_NAME" 2>&1 || true
    err "也可手动查看: docker logs -f ${APP_NAME}"
    exit 1
  fi
  if [ "$ELAPSED" -ge "$WAIT_TIMEOUT" ]; then
    printf '\n'
    err "等待超时(状态: ${STATUS})。最近 50 行日志如下:"
    "${DOCKER[@]}" logs --tail 50 "$APP_NAME" 2>&1 || true
    err "若日志里是启动慢而非报错, 可稍后手动确认: docker ps  (STATUS 列出现 (healthy) 即成功)"
    exit 1
  fi
  # 进度行: \r 回到行首覆盖刷新, 显示已等待/总超时/当前容器状态
  printf '\r等待中 [%ds/%ds] 状态:%s    ' "$ELAPSED" "$WAIT_TIMEOUT" "$CONTAINER_STATE"
  sleep 5
  ELAPSED=$((ELAPSED + 5))
done

# ============================================================
# 步骤 5.5: 自动填充状态说明(ss-a)
# ============================================================
if [ "$AUTO_FILL" = "1" ]; then
  info "自动填充已开启(站点: ${AUTO_FILL_RULES})"
  info "服务就绪后会自动导入采集规则、创建「自动填充·」任务并开跑, 稍等其引导日志..."
  sleep 10
  AF_LOGS="$("${DOCKER[@]}" logs --since 30m "$APP_NAME" 2>&1 | grep -F '[自动填充]' || true)"
  if [ -n "$AF_LOGS" ]; then
    info "自动填充引导日志(最近 15 条):"
    printf '%s\n' "$AF_LOGS" | tail -n 15 | sed 's/^/  | /'
  else
    warn "暂未读到自动填充日志(引导可能仍在等待首次采集或构建较慢)"
    warn "可稍后手动查看: docker logs ${APP_NAME} 2>&1 | grep -F '[自动填充]'"
  fi
  info "采集进度随时可在管理面板「任务」页查看; 若要自定义站点清单, 重跑时带: AUTO_FILL_RULES=<逗号分隔key> bash install.sh"
else
  warn "自动填充未开启(AUTO_FILL=0): 只部署了系统, 未预填任何书籍"
  warn "想开启: AUTO_FILL=1 bash install.sh (或在管理面板手动建规则与任务)"
fi
echo ""

# ============================================================
# 步骤 6: 打印访问信息
# ============================================================
trap - EXIT
if [ "$OS" = "Darwin" ]; then
  LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || true)"
else
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi
ok "小说管理系统部署完成!"
echo ""
info "访问地址:"
info "  本机      → http://localhost:${HOST_PORT}          (后台管理首页)"
if [ -n "${LAN_IP:-}" ]; then
  info "  局域网    → http://${LAN_IP}:${HOST_PORT}        (同一局域网内其他设备可访问)"
fi
info "  前台站点  → http://localhost:${HOST_PORT}/?view=home"
info "  (端口如自定义, 记得同步 docker-compose.yml 的 ports)"
echo ""
if [ -n "$MIRROR_INFO" ]; then
  info "Docker Hub 镜像加速器: ${MIRROR_INFO}"
fi
info "数据都在宿主机当前目录: ./db (数据库) 与 ./data (采集产物), 备份 = 拷贝目录"
info "常用命令: docker compose logs -f | docker compose ps | docker compose down"
info "更多说明(升级/备份/改端口/常见问题)见项目内 DEPLOY.md"
echo ""
echo "═══════════════════════════════════════════════"
ok "✅ 安装成功!"
echo "═══════════════════════════════════════════════"
# 版本与构建时间(便于 issue 反馈)
GIT_HEAD=$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")
BUILD_DATE=$(date '+%Y-%m-%d %H:%M:%S')
info "📦 heis 版本: ${GIT_HEAD} 构建于 ${BUILD_DATE}"
