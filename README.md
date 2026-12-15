# 九霄书城 — 小说采集与阅读系统（Next.js 16 + Prisma/SQLite）

规则驱动的小说采集与发布系统：管理端配置站点规则与采集任务，引擎按规则抓取（多引擎降级链）、清洗、落库；前台 1:1 复刻九霄中文网（jiuxiaozw.com）主题，含书城 / 书籍详情 / 阅读页 / 搜索 / 分类，直接消费库内数据。

> 生产/服务器部署（Docker 一键安装）请看 **[DEPLOY.md](./DEPLOY.md)**；本文覆盖功能总览、快速开始、本地开发与项目结构。

## 页面预览

| 前台首页（桌面 1:1 复刻） | 书籍详情页 |
|:---:|:---:|
| ![首页](./doc-screenshots/home.png) | ![书籍详情](./doc-screenshots/book.png) |

| 阅读页（暖纸纹理） | 管理后台（独立模版，零污染） |
|:---:|:---:|
| ![阅读页](./doc-screenshots/read.png) | ![管理后台](./doc-screenshots/admin.png) |

移动端访问自动切换 `mh-*` 版式（轮播 banner + 找書入口 + 底部标签栏）；桌面端 `rl-*` 版式（今日推薦 + 6 种书单 band 循环 + 更多書單）。

## 功能总览

### 开箱即用
- **自动种子**：`src/instrumentation.ts` 在服务启动时调用 `ensureSeeded()`，空库自动写入默认站点（九霄书城 / jiuxiao 主题）+ 15 分类 + blqiuge 采集规则 + 默认采集任务（pending）+ 6 本演示书籍（每本 3 章）。首次 `bun run dev` 即有内容可看，无需手动 seed。幂等（按 site/rule 计数守卫）。
- **Docker 一键部署**：`bash install.sh` 自动检测/安装 Docker、构建、启动、等健康检查；装完自动导入 7 个实测站点规则并开跑采集任务，约 20~40 分钟前台即有真实书籍（可关闭）。

### 采集引擎（`src/lib/crawl/`）
- **规则四段解析**：列表 / 详情 / 目录 / 正文，CSS / 正则 / JSON 字段提取，分页与翻页 Referer 链，编码识别（GBK 等），分卷排序，并发限速 + HostGate，封面本地化（webp）。
- **多引擎降级链**：native HTTP（curl 链）→ 代理池轮换 → 中继桥（3011）→ Scrapling 桥（3012，static/stealthy/playwright）→ Obscura 本地 chromium 反检测渲染，按站点防护级别自动降级。
- **反反爬**：UA 轮换、自适应加速（[1.0, 0.8, 0.6, 0.45]、FLOOR 300ms）、诱饵请求、浏览器重试闸门（仅 403/412/503 挑战信号触发）、hostGate 同站并发闸。
- **站级签名/解密代理**：对 token/签名/AES 类站点以外置 mini-service 承载（见下表），引擎 `tokenUrl` 钩子对接。

### 数据清洗
清洗在**采集入库时**自动进行（`cleanContentHtml`），也支持后台可视化管理与一键回洗：

- **双遍残片清理**：`removeAdLines` 内第一遍（规范化前，覆盖 `<p>` 源）+ `cleanContentHtml` 出口第二遍（规范化后，覆盖 `<br>`/换行源），根治 `https:///book/xxx.html`、`：。：m.` 等尾部残片。
- **后台「数据清洗」区块**：可视化噪声模式（正则）管理 —— 增删改 + 实时测试器（高亮命中）+ 扫描残留（返回脏章节数与样本）+ 一键清洗全库。模式存 Setting 表，保存后对扫描/清洗/新采集生效。
- **CLI 工具**：`scripts/reclean-chapters.ts`（全库回洗）、`scripts/scan-residual.ts`（残留巡检）。

### 管理端（13 大区块）
仪表盘 / 采集规则 / 采集任务 / 书籍管理 / 分类管理 / 站群系统 / 友链链轮 / 主题模板 / TXT下载 / **内容翻译** / **引擎部署** / **广告控制** / **数据清洗** / 系统设置。
- 站点规则 CRUD + 在线测试 + 极限校准（对模拟源站实测安全并发与速率）
- 任务：单书/批量/实时采集/定时增量 autoRefresh，每批保存进度（HMR 防误停、5 分钟恢复窗口）
- 书籍/章节管理、TXT 下载、统计看板
- **数据清洗**：可视化噪声模式管理 + 实时测试 + 扫描残留 + 一键清洗全库
- **广告控制**：6 个预设广告位（按阅读行为习惯分析：首页主视觉/信息流、阅读页标题下/正文末、列表侧栏/卡位），尺寸上限约束 + 启停开关 + 同位加权轮换，前台零广告零占位
- **站群系统**：站点可配主题（8 套）/ 伪静态风格（12 种）/ **前台预设语种** / 偏移量 / 链轮互链

### 前台（jiuxiaozw.com 1:1 复刻 + 8 套主题）
直接加载从源站抓取的**全量真实 CSS**（`public/jiuxiao.css`，合并源站全部 21 个 CSS chunk，含 `dn-*` 桌面双导航 / `mh-*` 移动端 / `rl-*` 桌面首页 / `book-*` 详情 / `reader-*` 阅读器全部原始 class 名），结构与 DOM 层级逐页对照源站重建。

- **桌面端**：sticky 主导航 + 栏目导航（分类下拉）、今日推薦 rl-hero、6 种书单 band 布局循环（cards/feature/column/carousel/shelf/quad × 6 暖色调）、更多書單合集
- **移动端**：轮播 banner、找書入口、band 流、底部标签栏
- **书籍详情页**：深色 hero 背景 + 数据栏 + 最新章節侧栏（真实尾部 16 章，`idx desc`）+ 目录弹窗（全量加载 + 多列网格 + 可滚动）
- **阅读页**：暖纸纹理 + 滚动模式（长章节内部滚动完整可见）+ 右侧工具栏 + 移动底栏 + 日/夜模式
- **前后台模版完全分离**：jiuxiao.css 仅在前台视图挂载期间动态注入，切回后台立即移除，管理端样式零污染
- **開始閱讀**进入第一章（`chapters[0]`，与源站语义一致）
- **字数统计**以章节聚合为准（`max(book.wordCount, sum(chapter.wordCount))`）
- **章节内容空态兜底**：未采集完成的章节（content 为 NULL）显示提示，不再空白
- **主题模板库（8 套）**：`jiuxiao` 九霄 1:1 / `ijj` 久久 1:1 + 6 套独立设计主题（通用壳 `GenericThemeShell`，按站点选用）：
  - `inkjade` 墨玉青（暗夜+青玉，书架）/ `crimson` 绯月（象牙纸+绯红，杂志）/ `celadon` 青瓷（青雾极简）/ `dusk` 暮云（影院式渐变）/ `frost` 霜白（冷白榜单行列表）/ `gilt` 鎏金（香槟高对比网格）
  - 每套主题独立配色/字体/页头形态/阅读版式，移动端自适应，站点切换即生效

### 多语种翻译（三引擎对比 / 站点语种预设 / 落库定稿）
阅读器支持三种语言切换，站点还可预设前台语种（站群系统 → 编辑站点 → 前台预设语种）：

| 语言 | 方式 | 延迟 | 需翻译服务 |
| --- | --- | --- | --- |
| **简体中文** (默认) | 原文直出 | 即时 | 否 |
| **繁體中文** | OpenCC 简→繁即时转换（不入库） | 即时(~0.3ms/KB) | 否 |
| **English** | 三引擎本地翻译另存 Translation 表（择优渲染） | 引擎而定，缓存后即时 | **是** |

- **站点语种预设**：列表/详情/搜索/阅读按站点 `lang` 取对应版本（简→繁即时 / 简→英查库择优，缺译回退简体）；阅读器内用户仍可随时切换。
- **三引擎**（translate-service, port 3016）：
  - `opus` — OPUS-MT ONNX（transformers.js Worker 线程，~6字/s，质量中）
  - `libre` — LibreTranslate 自托管（Argos-MT，~150字/s 最快，质量中）
  - `hymt` — 腾讯混元 HY-MT1.5-1.8B GGUF（llama.cpp，~5字/s，**质量最佳**）
- **引擎部署向导**（后台「引擎部署」）：三引擎预设卡片（简介/实测优缺点/最低部署要求），一键下载部署（opus 自动拉模型 / hymt GGUF 断点续传 / libre pip+模型脚本），进度实时。
- **引擎对比实验台**（后台「内容翻译 → 引擎对比」）：同章同文三引擎并排翻译，效果看译文并排、效率看耗时/字速（执行顺序 opus→libre→hymt，阶段间自动卸载腾内存）。
- **落库定稿 + 增量**：全本翻完自动全书扫描缺漏行（空/失败/漏标题）补译一次后定稿，定稿行不再修改；增量采集只补新章。
- **翻译时段控制**：后台可限制仅在时段内翻译（支持跨午夜，如 23:00~06:00），时段外自动入队暂停。
- 扩展语种：在 `mini-services/translate-service/index.ts` 的 `LANG_NAMES`/`MODEL_MAP` 增加条目即可。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 框架 | Next.js 16（App Router）+ React 19 + TypeScript 5 |
| 数据库 | Prisma ORM 6 + SQLite（单文件，零外部依赖） |
| UI | Tailwind CSS 4 + shadcn/ui |
| 运行时 | Bun 1.3+（开发/构建）；生产容器内为标准 node:22 |
| 采集侧 | 引擎运行于 node/next 进程；5 个 Bun 单文件代理 + 1 个可选 Python(Scrapling) 桥 |
| 部署 | Docker 多阶段构建（bun 构建 standalone → node:22-slim 运行）+ docker compose |

## 快速开始

### 本地开发

前置：安装 [Bun](https://bun.sh)（v1.3+）；可选 Python（仅 scrapling 桥需要）。

```bash
bun install                          # 安装依赖
cp .env.example .env                 # 环境变量模板(一行 DATABASE_URL)
bun run db:push                      # 建表(幂等, SQLite 自动创建 db/custom.db)
bun run dev                          # 启动 http://localhost:3000
```

启动后**空库自动种子**（`ensureSeeded`）：默认站点 + 分类 + 规则 + 任务 + 6 本演示书即就位。

| 地址 | 用途 |
| --- | --- |
| `http://localhost:3000/` | 后台管理（规则/任务/书籍/章节/数据清洗） |
| `http://localhost:3000/?view=home` | 前台站点（书城/阅读/搜索） |

⚠️ 后台无登录鉴权，勿直接暴露公网（生产部署方案见 DEPLOY.md）。

常用脚本：`db:push` 建表 / `db:generate` 生成 Client / `lint`、`tsc --noEmit` 质量门。注意 `db:reset` 是破坏性操作，生产禁用。

#### 本地测试/展示完整搭建（推荐步骤）

```bash
bun install && cp .env.example .env && bun run db:push   # 依赖 + 建库
bun run dev                                             # 主应用(3000), 空库自动种子
bash scripts/ensure-services.sh                         # 拉起全部 mini-services(中继/代理/翻译)
```

然后浏览器进 `http://localhost:3000/?admin=1`：
1. **采集任务** → 启动默认任务（或导入规则新建），几分钟出真实书籍；
2. **引擎部署** → 按卡片一键部署翻译引擎（opus 最快 ~2 分钟出效果；hymt 质量最佳需下载 1.1GB）；
3. **内容翻译** → 选书「试译3章」验证，前台阅读页切 EN 查看；
4. **站群系统** → 给站点挑主题（8 套）/ 伪静态风格 / 前台语种，前台即时生效；
5. **广告控制** → 建广告并启用，前台对应位置即时展示。

> Docker 生产/服务器部署见 **[DEPLOY.md](./DEPLOY.md)**（含 install.sh 一键安装）。

### Docker 一键安装（推荐生产）

前置：一台能装 Docker 的 Linux 服务器；首次构建约需 **4GB 内存 / 4GB 磁盘**。

```bash
# 一键安装(默认开启自动填充, 装完约 20-40 分钟有书)
git clone https://github.com/u4399com-beep/heis.git novel-system && cd novel-system
bash install.sh

# 远程一键(无需 git clone, 管道执行):
curl -fsSL https://raw.githubusercontent.com/u4399com-beep/heis/main/install.sh \
  | REPO_URL=https://github.com/u4399com-beep/heis.git bash

# 常用命令:
#   bash install.sh                  # 一键安装
#   bash install.sh --no-rebuild     # 仅 up -d(配合已构建镜像)
#   bash install.sh --no-autofill    # 不自动填充
#   bash install.sh --update         # 拉取最新并升级(升级前自动备份 DB)
#   bash install.sh --status         # 运行状态(容器/版本/数据大小)
#   bash install.sh --info           # 详细系统信息(站点·规则·书籍计数)
#   bash install.sh --version        # 版本(git 短哈希 + 提交日期)
#   bash install.sh --health         # 健康检查(返回 0=健康)
#   bash install.sh --doctor         # 健康诊断(13 项检查)
#   bash install.sh --logs           # 查看日志
#   bash install.sh --backup         # 手动备份 db + data
#   bash install.sh --restore        # 从备份恢复
#   bash install.sh --rollback       # 回滚到上一版本
#   bash install.sh --export-rules [filename]  # 导出规则 JSON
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
| `AUTO_FILL_RULES` | `fanqie,qimao,deqixs,80ge,jhssd,ttkan,bqg713` | 自动填充的规则键名 |
| `HOST_PORT` | `3000` | 宿主机暴露端口 |
| `USE_CN_MIRROR` | `1` | `1`=国内网络优化（Docker 镜像加速 + 依赖换国内源） |
| `ENABLE_TRANSLATE` | `0` | `1`=启动本地翻译服务（OPUS-MT 英文）；繁体即时转换不需此服务 |

启用英文翻译：
```bash
ENABLE_TRANSLATE=1 bash install.sh          # Docker
cd mini-services/translate-service && bun run dev   # 本地开发
# 后台「书籍管理」页对书籍触发批量翻译, 或 POST /api/admin/translate/book/{bookId}
```

## mini-services 支撑服务（按需启动）

| 端口 | 服务 | 用途 | 启动 |
| --- | --- | --- | --- |
| 3010 | `bqg713-proxy` | 笔趣阁 bqg713 AES-token 外置转换代理 | `cd mini-services/bqg713-proxy && bun run dev` |
| 3011 | `fetch-relay` | bun fetch 中继桥（TLS 指纹出路） | `cd mini-services/fetch-relay && bun run dev` |
| 3012 | `scrapling-bridge` | Scrapling 桥：static/stealthy/playwright 三模式 | `cd mini-services/scrapling-bridge && bun run dev` |
| 3013 | `qimao-proxy` | 七猫 API MD5 双签名 + 正文 AES 解密 | `cd mini-services/qimao-proxy && bun run dev` |
| 3014 | `deqixs-proxy` | 得奇小说网三参数动态签名代理 | `cd mini-services/deqixs-proxy && bun run dev` |
| 3015 | `xjp-proxy` | 新键盘小说网 var c 双层正文解密代理 | `cd mini-services/xjp-proxy && bun run dev` |
| 3016 | `translate-service` | OPUS-MT 本地翻译（英文，@xenova/transformers） | `cd mini-services/translate-service && bun run dev` |

- 本地开发：用到对应站点签名/解密代理时才需启动
- Docker 部署：5 个 bun 代理（3010/3011/3013/3014/3015）已随主容器共置，无需配置；Python 版 `scrapling-bridge` 不进默认镜像（可选增强）
- 请勿把 3010~3016 端口暴露到不受信任网络（`fetch-relay` 与 `scrapling-bridge` 钉死仅绑 127.0.0.1）

## 目录结构

```
prisma/schema.prisma        # 数据模型: Category/Site/Rule/Task/Book/Chapter/Translation 等
db/custom.db                # SQLite 运行时数据(不入版本库)
data/                       # 封面 covers/、TXT 下载产物、翻译模型(不入版本库)
src/app/                    # Next.js App Router: /api/admin|public|download + 前台页面
  └ api/admin/clean/        # 数据清洗 API(模式管理 + 扫描 + 一键清洗)
src/instrumentation.ts      # 服务启动 hook → ensureSeeded() 空库自动种子
src/lib/crawl/              # 采集引擎(fetcher/parser/cleaner/sorter/runner/storage/obscura/suggest)
src/lib/ensure-seeded.ts    # 开箱即用种子(站点/规则/任务/演示书籍)
src/lib/translate.ts        # 繁体(OpenCC)+英文(OPUS-MT)翻译
src/components/admin/       # 后台组件(CleanSection/RulesSection/BooksSection/...)
src/components/jiuxiao/     # 前台 jiuxiao 主题组件(Header/Footer/Home/Book/Read/Category)
src/components/public/      # 前台公共(PublicSite/data/ctx/types)
scripts/                    # 质量资产 + 运维工具(见下)
mini-services/              # 7 个支撑服务(各自独立 package.json)
docker/                     # 自动填充引导: autofill.mjs + autofill-rules.json
Dockerfile docker-compose.yml install.sh docker-entrypoint.sh   # 生产部署
```

### scripts/ 约定

- `seed.ts`：演示数据种子（复用 `ensureSeeded`，手动补种入口）
- `reclean-chapters.ts`：全库章节正文重跑 `cleanContentHtml`（存量回洗）
- `scan-residual.ts`：残留噪声巡检（扫描脏章节数 + 样本）
- `seed-rule-*.ts`：单站真实采集规则幂等入库；`seed-rules-v2.ts`：批量入库
- `ensure-services.sh`：端口巡检自愈（3000 down → setsid 拉起 dev server），被 cron 每 8h 调用
- `verify-ss-a-docker.ts` 等：Docker 断言资产（CI 级质量关）
- `archive/`：历史验证脚本归档（不参与 tsc/lint 质量门）

### 质量门

```bash
bun run lint          # 必须 0 错误 0 警告
bunx tsc --noEmit     # 主代码 + scripts 零错误
```

## 数据备份

本地模式数据全部在 `db/custom.db` 与 `data/`：停掉 dev server 后直接拷贝即可。Docker 模式：

```bash
bash install.sh --backup     # 手动备份 db + data → db.bak.<ts> + data.bak.<ts> (保留最近 5 份)
bash install.sh --restore    # 从备份恢复(交互选备份; 非交互默认最新)
```

详见 [DEPLOY.md](./DEPLOY.md)「备份与恢复」节。

## 免责声明

1. 本项目仅供**学习与研究**用途，**不得用于商业用途**。
2. 采集功能请仅用于你有权访问的目标站点，使用时请**遵守目标站点的服务条款/robots 协议**，合理控制访问频率，勿对目标站点造成干扰。
3. 通过本项目采集到的全部内容（文字/封面等）**版权归原作者及原网站所有**；请勿传播、转载或转售采集所得数据。
4. 因使用本项目而产生的任何法律问题与责任，由**使用者自行承担**；项目作者与贡献者不对任何滥用行为负责。
5. 若你是站点所有者、不希望被本项目内置规则采集，请提交 issue 说明，我们会在后续版本移除对应规则。
