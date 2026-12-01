# 九霄书城 — 小说采集与阅读系统（Next.js 16 + Prisma/SQLite）

规则驱动的小说采集与发布系统：管理端配置站点规则与采集任务，引擎按规则抓取（多引擎降级链）、清洗、落库；前台 1:1 复刻九霄中文网（jiuxiaozw.com）主题，含书城/书籍详情/阅读页/搜索/分类，直接消费库内数据。

> 生产/服务器部署（Docker 一键安装）请看 **[DEPLOY.md](./DEPLOY.md)**；本文覆盖功能总览、快速开始、本地开发与项目结构。

## 页面预览

| 前台首页（桌面 1:1 复刻） | 书籍详情页 |
|:---:|:---:|
| ![首页](./doc-screenshots/home.png) | ![书籍详情](./doc-screenshots/book.png) |

| 阅读页（暖纸纹理） | 管理后台（独立模版，零污染） |
|:---:|:---:|
| ![阅读页](./doc-screenshots/read.png) | ![管理后台](./doc-screenshots/admin.png) |

移动端访问自动切换 `mh-*` 版式（轮播 banner + 找書入口 + 底部标签栏）；桌面端 `rl-*` 版式（今日推薦 + 6 种书单 band 循环 + 更多書單）。

## 功能特性

- **零基础一键部署**：`bash install.sh` 自动检测（必要时安装）Docker、构建、启动、等健康检查、打印访问地址；装完自动导入 7 个实测站点规则并开跑采集任务，约 20~40 分钟前台即有真实书籍可读（可关闭）。
- **开箱即用自动种子**：`src/instrumentation.ts` 在服务启动时调用 `ensureSeeded()`，空库自动写入默认站点（九霄书城/jiuxiao 主题）+ 15 分类 + blqiuge 采集规则 + 默认采集任务（pending）+ 6 本演示书籍（每本 3 章）。无需手动 `bun run scripts/seed.ts`，首次 `bun run dev` 即有内容可看。幂等（按 site/rule 计数守卫，已有数据跳过）。
- **采集引擎**（`src/lib/crawl/`）：规则四段（列表/详情/目录/正文）解析、CSS/正则/JSON 字段提取、分页与翻页 Referer 链、编码识别（GBK 等）、正文清洗（广告模式/去壳页）、分卷排序、并发限速 + HostGate、封面本地化（webp）。
- **多引擎降级链**：native HTTP（curl 链）→ 代理池轮换 → 中继桥（3011）→ Scrapling 桥（3012，static/stealthy/playwright）→ Obscura 本地 chromium 反检测渲染，按站点防护级别自动降级。
- **站级签名/解密代理**：对 token/签名/AES 类站点以外置 mini-service 承载（见下表），引擎 `tokenUrl` 钩子对接。
- **管理端**：站点规则 CRUD + 在线测试、任务（单书/批量/实时采集/定时增量 autoRefresh）、书籍/章节管理、TXT 下载、统计看板、**数据清洗**（可视化噪声模式管理 + 实时测试 + 扫描残留 + 一键清洗全库）。
- **前台**：九霄中文网（jiuxiaozw.com）1:1 复刻主题。直接加载从源站抓取的**全量真实 CSS**（`public/jiuxiao.css`，合并源站全部 21 个 CSS chunk，含 `dn-*` 桌面双导航 / `mh-*` 移动端 / `rl-*` 桌面首页 / `book-*` 详情 / `reader-*` 阅读器全部原始 class 名），结构与 DOM 层级逐页对照源站重建。桌面端：sticky 主导航 + 栏目导航（分类下拉）、今日推薦 rl-hero、6 种书单 band 布局循环（cards/feature/column/carousel/shelf/quad × 6 暖色调）、更多書單合集；移动端：轮播 banner、找書入口、band 流、底部标签栏；书籍页：深色 hero 背景 + 数据栏 + 最新章節侧栏 + 目录弹窗；阅读页：暖纸纹理（reader-paper-v2.webp）+ 滚动模式 + 右侧工具栏 + 移动底栏。**前后台模版完全分离**：jiuxiao.css 仅在前台视图挂载期间动态注入，切回后台立即移除，管理端样式零污染。含日/夜模式切换（.dark + localStorage）。
  - **目录弹窗全量加载**：点击「查看全部目錄」一次性并发拉取全部章节（首页拿 tocTotal → 批量并发剩余分页 → 去重按 idx 排序），万章书秒级展开，旧版级联 effect 单页失败即卡死的缺陷已修；目录滚动区 `overflow-y:auto + max-height:70vh` + **多列网格**（`grid repeat(auto-fill,minmax(220px,1fr))`，桌面 4 列），全量章节可滚动浏览。
  - **最新章節真实尾部**：详情 API 单独查 `idx desc` 末尾 16 章，侧栏直接消费——不再受「首屏 100 条」推导限制（旧版侧栏显示的是 idx~87-100，非真实最新章）。
  - **字数统计以章节聚合为准**：详情 API 返回 `max(book.wordCount, sum(chapter.wordCount))`，修复 `book.wordCount` 未同步（如《九阴九阳》旧显 0 万字，实际 145 万字）的统计偏差。
  - **開始閱讀进入第一章**：按钮跳转 `chapters[0]`（idx=1），与源站语义一致（旧版误跳最后一章）。
  - **阅读页完整渲染**：`reader-page-window` 取消 `overflow:hidden` 裁剪，`reader-scroll-window` 改 `overflow-y:auto + max-height:calc(100vh-120px)`，长章节内部滚动完整可见（旧版裁剪在 577px 视口外内容丢失）。
  - **章节内容空态兜底**：未采集完成的章节（content 为 NULL）显示「本章內容暫未採集完成」提示，不再空白；已采集章节完整渲染全部段落。
  - **全库数据清洗**：`scripts/reclean-chapters.ts` 对库内全量章节正文重跑 `cleanContentHtml`，清除历史入库尾部残留的广告残片（`https:///book/xxx.html`、`：。：m.` 等）；书名/作者/简介/章节标题字段已确认零脏数据。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 框架 | Next.js 16（App Router）+ React 19 + TypeScript 5 |
| 数据库 | Prisma ORM 6 + SQLite（单文件，零外部依赖） |
| UI | Tailwind CSS 4 + shadcn/ui |
| 运行时 | Bun 1.3+（开发/构建）；生产容器内为标准 node:22 |
| 采集侧 | 引擎运行于 node/next 进程；5 个 Bun 单文件代理 + 1 个可选 Python(Scrapling) 桥 |
| 部署 | Docker 多阶段构建（bun 构建 standalone → node:22-slim 运行）+ docker compose |

## 快速开始（Docker 一键安装，推荐）

前置：一台能装 Docker 的 Linux 服务器（或 macOS + Docker Desktop）；首次构建约需 **4GB 内存 / 4GB 磁盘**。

```bash
# 一键安装(默认开启自动填充, 装完约 20-40 分钟有书)
git clone https://github.com/u4399com-beep/heis.git novel-system && cd novel-system
bash install.sh

# 远程一键(无需 git clone, 管道执行):
curl -fsSL https://raw.githubusercontent.com/u4399com-beep/heis/main/install.sh \
  | REPO_URL=https://github.com/u4399com-beep/heis.git bash

# 常用命令:
#   bash install.sh                  # 一键安装
#   bash install.sh --no-rebuild     # 仅 up -d, 不带 --build(配合已构建好的镜像)
#   bash install.sh --no-autofill    # 不自动填充
#   bash install.sh --update         # 拉取最新并升级(升级前自动备份 DB)
#   bash install.sh --status         # 查看运行状态(容器/版本/数据大小)
#   bash install.sh --info           # 详细系统信息(含站点·规则·书籍计数)
#   bash install.sh --version        # 查看版本(git 短哈希 + 提交日期)
#   bash install.sh --health         # 快速健康检查(返回 0=健康, 1=不健康; 适合 cron/监控)
#   bash install.sh --doctor         # 健康诊断 (13 项检查)
#   bash install.sh --upgrade-config # 配置迁移检查
#   bash install.sh --logs           # 查看日志
#   bash install.sh --backup         # 手动备份 db + data
#   bash install.sh --restore        # 从备份恢复
#   bash install.sh --rollback       # 回滚到上一版本 (等价 --restore 选最近备份)
#   bash install.sh --export-rules [filename]  # 导出全部规则为 JSON(不传文件名则输出到 stdout)
#   bash install.sh --import-rules <filename>  # 导入 legado 书源 JSON
#   bash install.sh --reset          # 恢复出厂设置
#   bash install.sh --uninstall      # 卸载
#   bash install.sh --help           # 完整帮助
# 装完访问: http://localhost:3000/ (后台)  ·  http://localhost:3000/?view=home (前台)
```

**常用环境变量**（`bash install.sh` 前设置）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AUTO_FILL` | `1` | `1`=装完自动导入 7 个站点规则并开跑；`0`=不自动填充 |
| `AUTO_FILL_RULES` | `fanqie,qimao,deqixs,80ge,jhssd,ttkan,bqg713` | 自动填充的规则键名（逗号分隔） |
| `HOST_PORT` | `3000` | 宿主机暴露端口 |
| `REPO_URL` | (内置) | 自定义仓库地址（远程一键安装或私有 fork 时用） |
| `INSTALL_DIR` | `./novel-system` | 远程安装时的克隆目标目录 |
| `USE_CN_MIRROR` | `1` | `1`=国内网络优化（Docker 镜像加速 + 构建依赖换国内源）；`0`=关闭 |
| `NO_BACKUP` | `0` | `1`=升级时跳过自动 DB 备份 |
| `WAIT_TIMEOUT` | `300` | 等待容器健康检查的超时秒数 |
| `ENABLE_TRANSLATE` | `0` | `1`=启动本地翻译服务（OPUS-MT，英文翻译）；`0`=不启动。**繁体即时转换不需此服务** |

## 多语种翻译（繁体 / 英文 / 可扩展）

阅读器支持三种语言切换（右上角语言胶囊按钮）：

| 语言 | 方式 | 延迟 | 是否需要翻译服务 |
| --- | --- | --- | --- |
| **简体中文** (默认) | 原文直出 | 即时 | 否 |
| **繁體中文** | OpenCC 简→繁即时转换 | 即时(~0.3ms/KB) | 否 |
| **English** | OPUS-MT 本地翻译 + DB 缓存 | 首次翻译 10-30s/章，缓存后即时 | **是** |

- **繁体**：基于 OpenCC 即时转换，零延迟、不入库，适合港台读者无缝切换。
- **英文**：基于 `@xenova/transformers` + OPUS-MT ONNX 模型的本地 CPU 翻译（无需 GPU/外部 API）。首次翻译时自动从 HuggingFace 下载模型（~50MB，缓存于 `data/models/`）。翻译结果持久化到数据库，后续读取即时返回。
- **扩展语种**：在 `mini-services/translate-service/index.ts` 的 `MODEL_MAP` 增加语对条目（如 `ja-en`、`ko-en`）即可，无需改编排逻辑。

启用英文翻译：

```bash
# Docker 部署: 加 ENABLE_TRANSLATE=1 启动翻译服务
ENABLE_TRANSLATE=1 bash install.sh
# 或已部署后修改:
ENABLE_TRANSLATE=1 docker compose up -d

# 本地开发: 单独启动翻译服务
cd mini-services/translate-service && bun run dev
# 然后在后台「书籍管理」页对书籍触发批量翻译, 或调 API:
# POST /api/admin/translate/book/{bookId}
```

脚本会自动：检测 Docker（缺失时询问并自动安装；国内网络自动切换阿里云/清华/中科大镜像站）→ 配置 Docker Hub 拉取加速器与构建期依赖源加速（可关），基础镜像直指国内可达镜像站并构建前预拉兜底（失败自动换站重试，官方名经加速器拉取兜底）→ 预检端口 → `docker compose up -d --build` → 等健康检查通过（最长 5 分钟）→ 打印访问地址。重复执行安全（幂等），数据不受影响。无需预装 git：脚本检测到缺失会自动补装（apt/dnf/yum），git 不可用时自动改走 GitHub 压缩包下载兜底（详见 [DEPLOY.md](./DEPLOY.md) FAQ 第 14 条）；系统缺 gpg 时自动补装或走免 gpg 的 `.asc` 密钥方式（详见 [DEPLOY.md](./DEPLOY.md) FAQ 第 15 条）。国内部署全链路说明见 [DEPLOY.md](./DEPLOY.md) FAQ 第 11 条。部署完成后，还可在管理后台「采集规则」页对每条规则一键「极限校准」——对着模拟源站的三档封禁策略实测安全并发与速率，推荐参数（同站并发上限等）一键写回规则（用法见 [DEPLOY.md](./DEPLOY.md) 第六节）。

装完后**自动填充默认开启**（`AUTO_FILL=1`）：自动导入番茄/七猫/得奇/八零/精华/天天看/笔趣阁 7 个站点规则，创建「自动填充·」任务并开跑，首次跑完约 20~40 分钟前台就有书；每条任务完成后每 30 分钟自动增量续采。不想自动填充：`AUTO_FILL=0 bash install.sh`。

访问地址：

| 地址 | 用途 |
| --- | --- |
| `http://localhost:3000/` | 后台管理（规则/任务/书籍/章节） |
| `http://localhost:3000/?view=home` | 前台站点（书城/阅读/搜索） |

> ⚠️ 系统当前**后台无登录鉴权**，请勿直接暴露公网；生产建议放内网或前面加反向代理做 Basic Auth / IP 白名单。
> 改端口、备份、升级、卸载与常见问题全部见 **[DEPLOY.md](./DEPLOY.md)**。

## 本地开发快速开始

前置：安装 [Bun](https://bun.sh)（v1.3+）；可选 Python（仅 scrapling 桥需要）。

```bash
bun install                          # 安装依赖
cp .env.example .env                 # 环境变量模板(内容即一行 DATABASE_URL, 按需修改)
bun run db:push                      # 建表(幂等, SQLite 首次会自动创建 db/custom.db)
bun run dev                          # 启动 http://localhost:3000
```

默认入口：`http://localhost:3000/` 后台管理；`http://localhost:3000/?view=home` 前台站点。
⚠️ 后台无登录鉴权，勿直接暴露公网（生产部署方案见 DEPLOY.md，含反向代理建议）。

常用脚本（package.json）：`db:push` 建表同步 / `db:generate` 生成 Prisma Client / `lint`、`tsc --noEmit` 质量门。
注意 `db:reset` 是破坏性操作（清库），生产数据上禁用。

## mini-services 支撑服务（按需启动）

| 端口 | 服务 | 用途 | 启动 |
| --- | --- | --- | --- |
| 3010 | `bqg713-proxy` | 笔趣阁 bqg713 AES-token 外置转换代理（`/rewrite` `/token`） | `cd mini-services/bqg713-proxy && bun run dev` |
| 3011 | `fetch-relay` | bun fetch 中继桥（TLS 指纹出路，`RequestInit.proxy`） | `cd mini-services/fetch-relay && bun run dev` |
| 3012 | `scrapling-bridge` | Scrapling 桥：static(curl_cffi)/stealthy(patchright 解 CF 挑战)/playwright 三模式 | `cd mini-services/scrapling-bridge && bun run dev`（需先按其说明装 Python venv） |
| 3013 | `qimao-proxy` | 七猫官方 API 逐请求 MD5 双签名 + 正文 AES 解密 | `cd mini-services/qimao-proxy && bun run dev` |
| 3014 | `deqixs-proxy` | 得奇小说网正文三参数动态签名链路代理 | `cd mini-services/deqixs-proxy && bun run dev` |
| 3015 | `xjp-proxy` | 新键盘小说网 var c 双层正文解密代理 | `cd mini-services/xjp-proxy && bun run dev` |

- 本地开发模式下属可选增强：用到对应站点的签名/解密代理时才需启动；
- **Docker 部署时 5 个 bun 代理（3010/3011/3013/3014/3015）已随主容器共置**，容器内 `127.0.0.1:301x` 语义与开发模式一致，无需任何配置；仅 Python 版 `scrapling-bridge` 不进默认镜像（可选增强，见 DEPLOY.md 第四节）；
- 站级签名/解密代理按需增补（命名范式 `mini-services/<site>-proxy`，端口 301x 顺延），规则侧以 `127.0.0.1:301x` URL 直连或引擎 `tokenUrl` 钩子对接；
- 请勿把 3010~3015 端口暴露到不受信任的网络（`fetch-relay` 与 `scrapling-bridge` 源码钉死仅绑 127.0.0.1）。

## 目录结构

```
prisma/schema.prisma        # 数据模型: Category/Site/Rule/Task/Book/Chapter 等
db/custom.db                # SQLite 运行时数据(不入版本库)
data/                       # 封面 covers/、TXT 下载产物(不入版本库)
src/app/                    # Next.js App Router: /api/admin|public|download + 前台页面
src/components/             # 业务组件 + ui/(shadcn 完整组件库)
src/lib/crawl/              # 采集引擎(fetcher/parser/cleaner/sorter/runner/storage/obscura/...)
scripts/                    # 质量资产(见下)
mini-services/              # 上表六个支撑服务(各自独立 package.json)
docker/                     # 自动填充引导: autofill.mjs + autofill-rules.json(9 站点清单)
Dockerfile docker-compose.yml install.sh docker-entrypoint.sh   # 生产部署(见 DEPLOY.md)
```

### scripts/ 约定

- `verify-ss-a-docker.ts` / `verify-kk-b-docker.ts` / `verify-ll-a-docker.ts`：三套 Docker 断言资产（断言计数 + `process.exit` 码），CI 级质量关，长期保留。
- `seed-rule-*.ts`：单站真实采集规则幂等入库脚本；`seed-rules-v2.ts`：真实站点批量入库。
- `seed.ts`：全新库演示数据种子（分类/默认站点/示例规则 3 条/演示书 6 本，空库守卫，可重复执行）。
- `mock-novel-site.ts`：本地 mock 站点（离线验证用）。
- `export-autofill-rules.ts` / `fix-dd-b-stale-task.ts`：运维工具。
- `archive/`：历史轮次验证脚本归档（历史 verify-*/e2e-*/探针/取证样本，只移不删，不参与 tsc/lint 质量门），考古与复跑参考用途，见 `archive/README.md`。

### 质量门

```bash
bun run lint          # 必须 0 错误 0 警告
bunx tsc --noEmit     # 主代码 + scripts 零错误
```

## 数据备份

本地模式下数据全部在 `db/custom.db` 与 `data/`：停掉 dev server 后直接拷贝这两个目录即可。Docker 模式可用一键命令：

```bash
bash install.sh --backup     # 手动备份 db + data → db.bak.<ts> + data.bak.<ts> (保留最近 5 份)
bash install.sh --restore    # 从备份恢复 (交互选备份; 非交互默认最新)
```

或参考 DEPLOY.md 的「备份与恢复」节与 FAQ 第 2 条。

## 免责声明

1. 本项目仅供**学习与研究**用途，**不得用于商业用途**。
2. 采集功能请仅用于你有权访问的目标站点，使用时请**遵守目标站点的服务条款/robots 协议**，合理控制访问频率，勿对目标站点造成干扰。
3. 通过本项目采集到的全部内容（文字/封面等）**版权归原作者及原网站所有**；请勿传播、转载或转售采集所得数据。
4. 因使用本项目而产生的任何法律问题与责任，由**使用者自行承担**；项目作者与贡献者不对任何滥用行为负责。
5. 若你是站点所有者、不希望被本项目内置规则采集，请提交 issue 说明，我们会在后续版本移除对应规则。
