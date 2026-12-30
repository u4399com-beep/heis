#!/bin/bash
# ============================================================
# build-stage.sh — 组装 ZCode Sites 部署 stage (.zcode-site/stage)
# 打包原则: 白名单 —— 只放运行站点必需的文件, 防 trace 杂项泄漏
# (skills/upload/download/参考 .exe 等一律不进包)
# 产物: Next standalone (server.js + .next + node_modules + public)
#       + 种子 DB(WAL checkpoint 一致快照) + 字体反爬映射表 + start.sh
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."

STAGE=.zcode-site/stage
rm -rf "$STAGE"
mkdir -p "$STAGE"

# 1. standalone 产物整体拷贝(已含 .next/.next/static、public、node_modules、
#    server.js、package.json、prisma 引擎 debian-openssl-3.0.x、sharp linux-x64)
cp -a .next/standalone/. "$STAGE/"

# 2. 剔除 NFT 误入包的运行时无关杂项(均无 src 运行时引用, 已逐一核实:
#    mini-services/* 仅注释提及且桥不在时自动降级 native 链)
rm -rf "$STAGE/skills" "$STAGE/upload" "$STAGE/download" "$STAGE/doc-screenshots" \
       "$STAGE/docker" "$STAGE/mini-services" "$STAGE/tests" "$STAGE/scripts" \
       "$STAGE/db" "$STAGE/Rules" "$STAGE/Jar" "$STAGE/node_modules/.cache" "$STAGE/docs"
rm -f  "$STAGE/README.md" "$STAGE/DEPLOY.md" "$STAGE/Dockerfile" "$STAGE/Dockerfile.scrapling" \
       "$STAGE/docker-compose.yml" "$STAGE/docker-entrypoint.sh" "$STAGE/install.sh" \
       "$STAGE/components.json" "$STAGE/eslint.config.mjs" "$STAGE/postcss.config.mjs" \
       "$STAGE/tsconfig.json" "$STAGE/bun.lock" "$STAGE/dev.log" "$STAGE/checktxt_log.txt" \
       "$STAGE/suiji.html" "$STAGE/suiji.txt" "$STAGE/suiji2.html" "$STAGE/suijiceshi.html" \
       "$STAGE/zybooklist.txt" "$STAGE/zybooklistgjz.txt" "$STAGE/BaseConfig.xml" \
       "$STAGE/ReplaceConfig.xml" "$STAGE/TaskConfig.xml" "$STAGE/NovelSpider.exe" \
       "$STAGE/"*.dll "$STAGE/package.json.bak"
# 源码映射与依赖内文档/测试(瘦身)
find "$STAGE/.next" -name "*.map" -delete 2>/dev/null || true

# 2.5 .env 不进包(deploy 拒收): 仅含 DATABASE_URL, start.sh 已显式导出同值
rm -f "$STAGE/.env" "$STAGE/.env.local" "$STAGE/.env.production"

# 3. 运行时必需补回(白名单)
mkdir -p "$STAGE/scripts" "$STAGE/db"
cp scripts/aaawz-font-map.json "$STAGE/scripts/"   # AAA 7 规则字体反爬映射(clean.fontMapFile)

# 3.5 作用域包自包含修复: 云端解包实测会丢弃顶层 node_modules 下的 @ 作用域目录
#     (实证: /app/node_modules/@prisma 整体缺失), 而 .prisma 与 .next/node_modules 下的
#     @ 目录存活。处置:
#     ① @prisma/client 嵌套复制到 .prisma/node_modules/@prisma/client —— Node 解析
#        .prisma/client/index.js 内 require('@prisma/client/runtime/library.js') 时
#        该目录在查找链上优先命中(云端实证 resolve 命中此处);
#     ② runtime/library.js 内嵌 .prisma/client/prisma-runtime/ 并 sed 改写生成代码
#        两处 require —— 即使嵌套目录再被丢弃客户端也自包含;
#     ③ 补 schema.prisma(生成客户端 config.dirname/engine 定位用);
#     ④ @img(glibc 变体 + colour)嵌套复制到 sharp/node_modules/@img 兜底,
#        并删 musl 变体(Debian 12 glibc 永不加载, 纯瘦身)。
mkdir -p "$STAGE/node_modules/.prisma/client/prisma-runtime"
cp -a "$STAGE/node_modules/@prisma/client/runtime/library.js" \
      "$STAGE/node_modules/@prisma/client/runtime/library.mjs" \
      "$STAGE/node_modules/.prisma/client/prisma-runtime/" 2>/dev/null || true
sed -i "s|require('@prisma/client/runtime/library.js')|require('./prisma-runtime/library.js')|g" \
      "$STAGE/node_modules/.prisma/client/index.js"
mkdir -p "$STAGE/node_modules/.prisma/node_modules/@prisma"
rm -rf "$STAGE/node_modules/.prisma/node_modules/@prisma/client"
cp -a "$STAGE/node_modules/@prisma/client" "$STAGE/node_modules/.prisma/node_modules/@prisma/client"
cp -a node_modules/.prisma/client/schema.prisma "$STAGE/node_modules/.prisma/client/schema.prisma"
rm -rf "$STAGE/node_modules/@img/sharp-libvips-linuxmusl-x64"
mkdir -p "$STAGE/node_modules/sharp/node_modules/@img"
for d in sharp-linux-x64 colour sharp-libvips-linux-x64; do
  if [ -d "$STAGE/node_modules/@img/$d" ]; then
    rm -rf "$STAGE/node_modules/sharp/node_modules/@img/$d"
    cp -a "$STAGE/node_modules/@img/$d" "$STAGE/node_modules/sharp/node_modules/@img/$d"
  fi
done

# 4. 种子 DB: WAL checkpoint 出一致快照(含 3 站点配置 + 9 内置规则)
python3 - <<'PY'
import sqlite3
src = sqlite3.connect('db/custom.db')
dst = sqlite3.connect('.zcode-site/stage/db/custom.db')
src.backup(dst)
dst.close(); src.close()
PY

# 5. 安全检查: .env 与私钥绝不进包
if find "$STAGE" -maxdepth 3 -name ".env*" -not -name "*.example" | grep -q .; then
  echo "FATAL: stage 中发现 .env 文件, 终止" >&2
  exit 1
fi

# 6. start.sh(改自 site-deploy 模板 node.sh): 端口/绑定/内存 + 数据持久化
#    /data 或 /app 不可写时自动降级包内目录(服务仍可用, 数据随实例)
cat > "$STAGE/start.sh" <<'EOF'
#!/usr/bin/env bash
# ZCode Sites start.sh — Next.js standalone (小说采集阅读站群)
# 运行时数据持久化: DB 种子首启复制到 $DATA_DIR/db; cwd 相对 data/(封面webp/
# 章节txt/下载/cookie 持久化) 软链到 $DATA_DIR —— 实例回收前全部落在 /data
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}"

# 数据根目录: 默认 /data; 不可写则退回包内 appdata(服务仍可用, 数据随实例)
DATA_DIR="${DATA_DIR:-/data}"
mkdir -p "$DATA_DIR/db" "$DATA_DIR/appdata" 2>/dev/null || true
if ! touch "$DATA_DIR/.wtest" 2>/dev/null; then
  DATA_DIR="$PWD/appdata"
  mkdir -p "$DATA_DIR/db" "$DATA_DIR/appdata" 2>/dev/null || true
else
  rm -f "$DATA_DIR/.wtest"
fi
export DATA_DIR

{
  echo "=== boot $(date -Iseconds) uid=$(id -u) ==="
  if [ ! -f "$DATA_DIR/db/custom.db" ] && [ -f db/custom.db ]; then
    cp db/custom.db "$DATA_DIR/db/custom.db" && echo "seed db copied" || echo "WARN: seed copy failed"
  fi
  export DATABASE_URL="file:$DATA_DIR/db/custom.db"
  if [ ! -e data ]; then
    ln -s "$DATA_DIR/appdata" data && echo "data symlink ok" || echo "WARN: data symlink failed (/app read-only?)"
  fi
} >> "$DATA_DIR/boot.log" 2>&1

export DATABASE_URL="file:$DATA_DIR/db/custom.db"
exec node server.js
EOF
chmod +x "$STAGE/start.sh"

# 7. 体积与文件数报告(限制: unpacked ≤ 400MB / ≤ 20000 文件 / 单文件 ≤ 25MB)
echo "--- stage report ---"
du -sh "$STAGE"
echo "files: $(find "$STAGE" -type f | wc -l)"
BIG=$(find "$STAGE" -type f -size +25M | head -5)
[ -n "$BIG" ] && { echo "FATAL: 超 25MB 单文件:" >&2; echo "$BIG" >&2; exit 1; } || true

# 8. 自包含验证: 模拟云端"顶层 @ 作用域目录被丢弃"场景, 客户端必须仍可加载
mv "$STAGE/node_modules/@prisma" "$STAGE/node_modules/@prisma.bak" 2>/dev/null || true
if (cd "$STAGE" && node -e "require(process.cwd() + '/node_modules/.prisma/client/index.js')" 2>/dev/null); then
  echo "prisma self-contained: OK (@prisma 缺失时客户端仍可加载)"
else
  echo "FATAL: prisma 客户端不自包含, 终止" >&2
  mv "$STAGE/node_modules/@prisma.bak" "$STAGE/node_modules/@prisma" 2>/dev/null || true
  exit 1
fi
mv "$STAGE/node_modules/@prisma.bak" "$STAGE/node_modules/@prisma" 2>/dev/null || true
echo "build-stage done"