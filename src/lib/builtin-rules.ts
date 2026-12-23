// ============================================================
// builtin-rules — 内置采集规则库(代码即唯一事实源, 固化到系统内)
// ============================================================
// 固化范围(4 族 9 条规则 + 3 个源站站点):
//   aaawz 主规则  ×1   AAA小说(www.aaawz.cc)·首页列表采集
//   aaawz 子库    ×6   按 siteid 拆分的独立采集规则(玄幻奇幻/玄幻修炼/综合精品/科幻末日/男频主站/女生频道)
//   ijjxs        ×1   久久小说下载网(www.ijjxsxzw.com)·全站列表采集
//   blqiuge      ×1   笔趣阁(www.blqiuge.cc)·首页最近更新采集
//
// 固化语义(ensureBuiltinRules, 启动时自动执行, 幂等):
//   1. 缺失自动补建 —— 库被重置/规则被误删后, 下次启动自动恢复(不依赖手工跑脚本)
//   2. 版本化升级 —— 内置规则版本号写在描述尾部标记「[内置规则 v{N}]」;
//      代码内 BUILTIN_VERSION 提升后, 启动同步自动把新配置推送到库(站点结构/反爬
//      对策演进不再需要手工逐环境跑种子脚本)
//   3. 用户改动按版本保护 —— 库内版本 >= 代码版本时跳过不覆盖(管理端的手工微调
//      在两次版本升级之间得以保留); enabled 开关永远视为用户资产, 任何同步都不动
//   4. 收编历史规则 —— 早年由一次性脚本写入的无标记规则, 首次同步自动收编并打标
//   5. 站点仅补缺 —— Site 携带主题/伪静态等用户资产, 只在域名缺失时创建, 绝不覆盖
//
// 删除保护: API 层(单删/批删)依据描述标记拦截内置规则删除 —— 固化规则只允许
//   「停用」(enabled=false), 不允许删除; 即使绕过 API 直改库, 重启也会自动补回。
// ============================================================
import { db } from './db'
import { parseRuleConfig, collectRegexIssues } from './crawl/types'
import type { RuleConfig, SearchRule } from './crawl/types'

/** 内置规则版本: 修改任一内置规则配置/描述后 +1, 启动同步自动推送新版本到库 */
export const BUILTIN_VERSION = 5

/** aaawz 主规则名(子库规则名 = 前缀 + 子库名, 脚本薄封装按此区分) */
export const AAAWZ_MAIN_RULE_NAME = 'AAA小说(www.aaawz.cc)·首页列表采集'

/** 描述尾部版本标记(识别内置规则 + 记录库内版本) */
const BUILTIN_TAG_RE = /\[内置规则 v(\d+)\]\s*$/

/** 读取描述中的内置版本号(无标记=0) */
export function builtinVersionOf(description: string | null | undefined): number {
  const m = description?.match(BUILTIN_TAG_RE)
  return m ? parseInt(m[1] ?? '0', 10) : 0
}

/** 是否内置规则(依据描述尾部标记判定, 与 API 删除保护共用) */
export function isBuiltinRuleDescription(description: string | null | undefined): boolean {
  return builtinVersionOf(description) > 0
}

// 内置配置允许 search 段只写 { enabled: false }(引擎 sanitizer 对缺 urlTemplate/resultUrl
// 的 search 段整段丢弃, 等价于不启用搜索) —— 比强凑全字段诚实
type BuiltinRuleConfig = Omit<RuleConfig, 'search'> & { search?: Partial<SearchRule> }

/** 内置规则族(用于按族同步/脚本薄封装) */
export type BuiltinFamily = 'aaawz' | 'ijjxs' | 'blqiuge'

// ============================================================
// 族 1: AAA小说(www.aaawz.cc) —— 主规则
// ============================================================
// 反爬体系: Vue SPA(hash路由) + lz-string API压缩 + 字体字形交换 + 动态字符替换
// 攻克: list/book/toc 用 HTTP + api-list/api-info/api-chapterlist(parseJsonBody 自动
//   lz-string 解码); content 用 api-chapter HTTP(JSON) + 响应独立字体映射表还原真实字
//   (与 toc 字体不同!); search 用 POST /api-search multipart 表单(引擎 curl 链兜底
//   TLS 指纹拦截)
const AAAWZ_MAIN: BuiltinRuleConfig = {
  list: {
    enabled: true,
    // api-list-{page}: lz-string compressToBase64 编码的 JSON 数组(parseJsonBody 自动解码)
    // 解码后字段: tid(书ID), siteid(站点子库ID!每本书不同: 17/8/21/1/10/3/9/22/2/6/35...),
    //   articlename(书名), author, intro, imgurl(封面), chapters(章节数)
    // ⚠️ siteid 必须从列表项提取后传入 bookUrl 模板 —— 写死任意值(如 17)会让其它子库
    //   的书全部返回 {"error":"获取数据失败"}(HTTP 200 但无任何书籍字段)
    urlTemplate: 'https://www.aaawz.cc/api-list-{page}',
    itemSelector: { type: 'json', expression: '.' }, // 根数组
    fields: {
      title: { type: 'json', expression: 'articlename' },
      tid: { type: 'json', expression: 'tid' },
      siteid: { type: 'json', expression: 'siteid' },
      // bookUrl = api-info URL(HTTP JSON, lz-string 自动解码); book 段访问此 URL 提取元数据
      // (hash URL #/book/{tid}/{siteid} HTTP 抓不到 SPA 内容, 改用 api-info API)
      // {tid}/{siteid} 均为上方已提取字段(parseList 两阶段: 非 const 先行, const 模板引用)
      bookUrl: { type: 'const', expression: 'https://www.aaawz.cc/api-info-{tid}-{siteid}?format=g2' },
    },
    pagination: { enabled: true, maxPages: 1 },
  },
  book: {
    enabled: true,
    // bookUrl 已由 list 段模板合成为 api-info-{tid}-{siteid}(siteid 从列表项提取,
    // 每本书不同 —— 不能写死); api-info 响应: lz-string 编码的 JSON(自动解码)
    fields: {
      name: { type: 'json', expression: 'articlename' },
      cover: { type: 'json', expression: 'imgurl' },
      author: { type: 'json', expression: 'author' },
      intro: { type: 'json', expression: 'intro' },
      latestChapter: { type: 'json', expression: 'lastchapter' },
      // 完结标志: fullflag=1 → 完结; =0 落空走简介/末章启发式
      status: { type: 'json', expression: 'fullflag', replaceFrom: '^1$', replaceTo: '完结' },
    },
  },
  toc: {
    enabled: true,
    // tocLink: 从 bookUrl(api-info-{tid}-{siteid}) 提取 tid/siteid → api-chapterlist
    // d.0 = bookUrl path 第一个数字(tid), d.1 = siteid(真实值, 随书变化)
    tocLink: {
      type: 'const', expression: 'https://www.aaawz.cc/api-chapterlist-{d.0}-{d.1}?format=g2',
    },
    itemSelector: { type: 'json', expression: 'chapters' },
    fields: {
      cid: { type: 'json', expression: 'cid' },
      title: { type: 'json', expression: 'title' },
      // 章节 URL = 内容 API(HTTP JSON, 响应含 content(lz-string 压缩) + font.url);
      // 与 toc 同会话(均无 cookie 的 HTTP 请求) → toc/content 字体各自稳定可缓存。
      // (不用 #/read hash URL: 浏览器会话有独立 cookie → 字体与 HTTP 会话不同,
      //  toc 字体映射表对浏览器渲染正文失效)
      url: { type: 'const', expression: 'https://www.aaawz.cc/api-chapter-{d.0}-{d.1}-{cid}?format=g2' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    // api-chapter-{tid}-{siteid}-{cid}: JSON 响应 {version, content(lz-string 压缩), font{url}}
    // lzDecode 解压 content; font.url 由 runner 唤起 ensureFontMap 动态映射(逐响应字体)
    fields: {
      content: { type: 'json', expression: 'content', lzDecode: true },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  search: {
    // 单本模式书名搜索: POST /api-search multipart 表单(裸 fetch POST 被 TLS 指纹拦截
    // → 引擎 curl 链兜底); articlename 带 <em> 高亮标签 → stripTags 剥离后精确匹配
    enabled: true,
    urlTemplate: 'https://www.aaawz.cc/api-search',
    method: 'POST',
    bodyFields: { keyword: '{keyword}', page: '1', size: '10' },
    resultSelector: { type: 'json', expression: 'data.books' },
    resultFields: {
      tid: { type: 'json', expression: 'tid' },
      siteid: { type: 'json', expression: 'siteid' },
    },
    resultUrl: { type: 'const', expression: 'https://www.aaawz.cc/api-info-{tid}-{siteid}?format=g2' },
    resultTitle: { type: 'json', expression: 'articlename', stripTags: true },
  },
  // engine=auto: aaawz 按 TLS 指纹/IP 频率间歇性拦截脚本流量 —— HTTP 失败自动升级 browser。
  // relayTransport=true: node 运行时 undici/OpenSSL TLS 指纹被限流层区别对待, HTTP 请求
  //   交 bun 中继桥(mini-services/fetch-relay:3011)代发, 桥不在时自动降级 native 链。
  // noCurlFallback=true: curl 传输(OpenSSL 指纹)同样被限流层恒拒, 整链禁用。
  // retries=0(单轮): 站点限流对"突发连发"极敏感, 多层重试挤同一窗口只会加深封锁,
  //   恢复交 runner 层跨窗口重试(书籍页 30s×3轮 / 目录页 20s×3轮)。
  fetch: { engine: 'auto', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 30000, retries: 2, noCurlFallback: true, relayTransport: true },
  clean: {
    removeSelectors: ['.top-nav', '.touch-areas', 'button', 'script', 'style', 'iframe'],
    adPatterns: [],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'],
    normalize: true,
    // 字体反爬还原: 字符"蛐"(字形"分") → 真实字"分"(映射表 scripts/aaawz-font-map.json);
    // 响应级动态映射(ensureFontMap)优先于该静态表
    fontMapFile: 'scripts/aaawz-font-map.json', plainText: false,
    // 短章节标记: 正文 <500 字标 contentStatus='truncated', 增量更新时优先重采覆盖
    minChapterTextLength: 500,
    // 鉴黄守卫已全局关闭(2026-12 用户指令): 需要时把 enabled 改回 true
    contentGuard: { enabled: false, threshold: 3, sampleContentLength: 3000 },
  },
}

// ============================================================
// 族 1: AAA小说 子库规则 —— 按 siteid 拆分独立调度
// ============================================================
// 背景: aaawz 聚合多个底层源站, api-list-{page} 返回所有子库混合列表, 每本书携带
//   siteid 标识所属子库; 无按子库查询的独立 API, 只能从混合列表按 siteid 过滤。
//   拆分后各子库可独立调度采集(更新频率/优先级差异化)。
// 子库推断(按 api-list-1 采样书名归类, 站点未公开官方命名):
//   1=玄幻奇幻 3=玄幻修炼 8=综合精品 10=科幻末日 17=男频主站 21=女生频道
const AAAWZ_SOURCES: ReadonlyArray<{ siteid: string; name: string; desc: string }> = [
  { siteid: '1', name: '玄幻奇幻库', desc: '万相之王/遮天 等玄幻奇幻类' },
  { siteid: '3', name: '玄幻修炼库', desc: '九星霸体诀 等玄幻修炼类' },
  { siteid: '8', name: '综合精品库', desc: '龙族/重生之人渣反派 等综合精品' },
  { siteid: '10', name: '科幻末日库', desc: '全球冰封 等科幻末日类' },
  { siteid: '17', name: '男频主站库', desc: '十日终焉/宦海官途 等男频主站' },
  { siteid: '21', name: '女生频道库', desc: '江医生/死亡万花筒/梦魇直播间 等女生频道' },
]

/** 单子库规则模板: 复用主规则四段 + fetch + clean, 仅 list 段加 filter 按 siteid 过滤 */
function buildAaawzSourceRule(siteid: string): BuiltinRuleConfig {
  return {
    list: {
      enabled: true,
      // 同一 api-list-{page} 端点(混合所有子库), 由 filter 按 siteid 过滤本子库书籍
      urlTemplate: 'https://www.aaawz.cc/api-list-{page}',
      itemSelector: { type: 'json', expression: '.' },
      filter: { field: 'siteid', value: siteid, mode: 'include' },
      fields: {
        title: { type: 'json', expression: 'articlename' },
        tid: { type: 'json', expression: 'tid' },
        siteid: { type: 'json', expression: 'siteid' },
        bookUrl: { type: 'const', expression: 'https://www.aaawz.cc/api-info-{tid}-{siteid}?format=g2' },
      },
      // 子库分散在混合列表中(每页16本/6子库≈每子库2-3本), 需多翻几页聚齐
      pagination: { enabled: true, maxPages: 1 },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'json', expression: 'articlename' },
        cover: { type: 'json', expression: 'imgurl' },
        author: { type: 'json', expression: 'author' },
        intro: { type: 'json', expression: 'intro' },
        latestChapter: { type: 'json', expression: 'lastchapter' },
        status: { type: 'json', expression: 'fullflag', replaceFrom: '^1$', replaceTo: '完结' },
      },
    },
    toc: {
      enabled: true,
      tocLink: { type: 'const', expression: 'https://www.aaawz.cc/api-chapterlist-{d.0}-{d.1}?format=g2' },
      itemSelector: { type: 'json', expression: 'chapters' },
      fields: {
        cid: { type: 'json', expression: 'cid' },
        title: { type: 'json', expression: 'title' },
        url: { type: 'const', expression: 'https://www.aaawz.cc/api-chapter-{d.0}-{d.1}-{cid}?format=g2' },
      },
      pagination: { enabled: false, maxPages: 1 },
    },
    content: {
      enabled: true,
      fields: { content: { type: 'json', expression: 'content', lzDecode: true } },
      pagination: { enabled: false, maxPages: 1 },
    },
    search: { enabled: false }, // 子库规则不开搜索(搜索走主规则全库)
    fetch: { engine: 'auto', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 30000, retries: 2, noCurlFallback: true, relayTransport: true },
    clean: {
      removeSelectors: ['.top-nav', '.touch-areas', 'button', 'script', 'style', 'iframe'],
      adPatterns: [],
      whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'],
      normalize: true,
      fontMapFile: 'scripts/aaawz-font-map.json', plainText: false,
      minChapterTextLength: 500,
      // 鉴黄守卫已全局关闭(2026-12 用户指令): 需要时把 enabled 改回 true
      contentGuard: { enabled: false, threshold: 3, sampleContentLength: 3000 },
    },
  }
}

// ============================================================
// 族 2: 久久小说下载网(www.ijjxsxzw.com) —— Jieqi CMS 自定义 URL 结构
// ============================================================
// 站点结构: 列表页 /txt/listinfo-...-r_{page}.html; 书籍页 /txt/{id}.html;
//   目录页 /read/{id}/; 正文页 /read/{id}/{cid}.html(.view_content)
// 反爬: 无字体/lz-string, 标准 HTML 站; 启用短章节(<500字)标记 + 同书变体去重(titleKey)
const IJJXS: BuiltinRuleConfig = {
  list: {
    enabled: true,
    // listinfo 分页 URL: c_0=全分类(改 c_{N} 采特定分类, 如 c_11=玄幻/c_9=女生), r_{page}=页码
    urlTemplate: 'https://www.ijjxsxzw.com/txt/listinfo-p_0-c_0-last_0-q_0-r_{page}.html',
    // 列表项 = 书籍链接 <a href="/txt/{id}.html">书名</a>
    itemSelector: { type: 'css', expression: 'a[href^="/txt/"][href$=".html"]' },
    fields: {
      // bookUrl = 链接 href(相对路径, parser absolutize 自动补全为绝对 URL)
      bookUrl: { type: 'css', expression: 'a[href^="/txt/"]', attr: 'href' },
      title: { type: 'css', expression: 'a[href^="/txt/"]', attr: 'text' },
    },
    pagination: { enabled: true, maxPages: 1 },
  },
  book: {
    enabled: true,
    fields: {
      // 书名: <title> 格式 "哑舍6txt下载_玄色_纯美小说_久久小说网", regex 取 txt下载 前
      name: { type: 'regex', expression: '<title>([^_]+?)txt', flags: 'is' },
      cover: { type: 'css', expression: '.pic img', attr: 'src' },
      // 作者/分类: .kv 内 "书籍作者：玄色" / "书籍分类：耽于纯美"
      author: { type: 'regex', expression: '书籍作者[：:]\\s*([^<\\s][^<]{1,30})', flags: 's' },
      category: { type: 'regex', expression: '书籍分类[：:]\\s*([^<\\s][^<]{1,20})', flags: 's' },
      intro: { type: 'css', expression: '.desc', stripTags: true },
      // 状态: .kv .sfwj "写作进度：已完结/连载中" → 归一化 已完结→完结
      status: {
        type: 'regex', expression: '写作进度[：:]\\s*([^<\\s][^<]{1,15})', flags: 's',
        replaceFrom: '已完结', replaceTo: '完结',
      },
    },
  },
  toc: {
    enabled: true,
    // tocLink: 从 bookUrl(/txt/{id}.html) 提取 id → /read/{id}/ 目录页({d.0}=path 第一个数字)
    tocLink: { type: 'const', expression: 'https://www.ijjxsxzw.com/read/{d.0}/' },
    itemSelector: { type: 'css', expression: '.chapter-list li a' },
    fields: {
      url: { type: 'css', expression: '.chapter-list li a', attr: 'href' },
      title: { type: 'css', expression: '.chapter-list li a', attr: 'text' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    fields: {
      content: { type: 'css', expression: '.view_content', stripTags: false },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  // 站内搜索为非标准表单(/e/search/index.php), 暂不启用(列表采集已覆盖)
  search: { enabled: false },
  fetch: { engine: 'auto', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 20000, retries: 2 },
  clean: {
    removeSelectors: ['script', 'style', 'iframe', '.ai-review-box', '.user-review-form', '.top-float', 'header', '.search', '.read-foot', '.author-side', 'nav'],
    adPatterns: [],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'],
    normalize: true,
    plainText: false,
    // 短章节标记: 正文 <500 字标 truncated, 增量重采覆盖
    minChapterTextLength: 500,
    // 鉴黄守卫已全局关闭(2026-12 用户指令): 需要时把 enabled 改回 true
    contentGuard: { enabled: false, threshold: 3, sampleContentLength: 3000 },
  },
}

// ============================================================
// 族 3: 笔趣阁(www.blqiuge.cc) —— 顶点小说网克隆, GBK 编码 SSR
// ============================================================
// 站点结构: 首页最近更新 .up .l.bd li(.s1分类/.s2书/.s3最新章/.s4作者/.s5日期);
//   书籍页 /book/{id}/ (og:novel 全套 meta); 目录 .listmain dd a
//   (href="/book/{bid}/{cid}.html"); 正文 www 端对数据中心 IP 截断
//   ("后面还有N个字内容被隐藏了"+引流 114xs.cc), 但 m.blqiuge.cc 同 ID 空间
//   (book_{bid}/{cid}.html) 提供章内分页(_2/_3.html)且截断更少 —— 内容段改写
//   URL 到 m 站 + 章内分页合并, 拿到约 80%~100% 正文(部分书完全无隐藏)。
// GBK 编码: fetcher decodeBuffer 三级探测自动转码。
const BLQ: BuiltinRuleConfig = {
  list: {
    enabled: true,
    // 首页最近更新模块(单页, ~30 本; 采集任务范围 1-1, 无翻页)
    urlTemplate: 'https://www.blqiuge.cc/',
    itemSelector: { type: 'css', expression: '.up .l.bd li' },
    fields: {
      title: { type: 'css', expression: '.s2 a', attr: 'text' },
      // bookUrl 相对路径 /book/{id}/, parser absolutize 自动补全
      bookUrl: { type: 'css', expression: '.s2 a', attr: 'href' },
      author: { type: 'css', expression: '.s4', attr: 'text' },
      // .s1 = "[玄幻小说]", replaceFrom 剥中括号 → 玄幻小说
      category: { type: 'css', expression: '.s1', attr: 'text', replaceFrom: '\\[|\\]', replaceTo: '' },
      latestChapter: { type: 'css', expression: '.s3 a', attr: 'text' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  book: {
    enabled: true,
    fields: {
      name: { type: 'css', expression: "meta[property='og:novel:book_name']", attr: 'content' },
      author: { type: 'css', expression: "meta[property='og:novel:author']", attr: 'content' },
      // "玄幻小说"→"玄幻"(与站内分类口径对齐, replaceFrom 剥尾部"小说")
      category: { type: 'css', expression: "meta[property='og:novel:category']", attr: 'content', replaceFrom: '小说$', replaceTo: '' },
      cover: { type: 'css', expression: "meta[property='og:image']", attr: 'content' },
      intro: { type: 'css', expression: "meta[property='og:description']", attr: 'content' },
      latestChapter: { type: 'css', expression: "meta[property='og:novel:latest_chapter_name']", attr: 'content' },
      // "连载"→"连载中"(归一化站内状态口径)
      status: { type: 'css', expression: "meta[property='og:novel:status']", attr: 'content', replaceFrom: '^连载$', replaceTo: '连载中' },
    },
  },
  toc: {
    enabled: true,
    itemSelector: { type: 'css', expression: '.listmain dd a' },
    fields: {
      title: { type: 'css', expression: 'a', attr: 'text' },
      // 关键: www 章节链 /book/{bid}/{cid}.html → m 站同 ID 页面($1/$2 反向引用,
      // applyTransform 走 String.replace 支持捕获组)。m 站章内分页可见 + 截断更少;
      // www 目录页内另有 /book/{id}/(书籍页)链接不在 dd 内, 不会被误改写
      url: {
        type: 'css', expression: 'a', attr: 'href',
        replaceFrom: '^/book/(\\d+)/(\\d+)\\.html$', replaceTo: 'https://m.blqiuge.cc/book_$1/$2.html',
      },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    fields: {
      content: { type: 'css', expression: '#chaptercontent', attr: 'html' },
    },
    // 章内分页合并: m 站长章拆 _2/_3.html 页, #pb_next 文案是“下一章”但 href 指向
    // 分页(末页反向链回 _2); regex 只匹配 {cid}_{N}.html 形态 → 永不误入下一章,
    // visited 防回环, 末页无匹配自然停止; 默认“下一页”文本兑底在此站无命中。
    // joinWith 必须显式 <br/>: 源站每页内容是单行, 页间无分隔符会把上页页脚
    // (记住手机版网址…)与下页正文拼到同一行, 行界广告模式误吞下页整页正文
    pagination: {
      enabled: true,
      maxPages: 10,
      joinWith: '<br/>',
      nextLink: { type: 'regex', expression: 'href="(/book_\\d+/\\d+_\\d+\\.html)"' },
    },
  },
  search: { enabled: false },
  // engine=auto: www/m 均间歇性 403/503(数据中心 IP 风控), HTTP 失败自动升级浏览器渲染
  fetch: { engine: 'auto', uaMode: 'rotate', autoCookie: true, referer: true, refererChain: true, timeout: 20000, retries: 2 },
  clean: {
    removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'],
    adPatterns: [
      // 全部用 [^\n<>] 有界量词(在 <br>/标签/换行处停): 源站每页内容是单行,
      // 开放 .* 会吞到行尾的跨段正文; 60/100/40 字上限按实测垃圾行长度留余量
      '(www\\.)?blqiuge\\.cc',
      'm\\.blqiuge\\.cc',
      '114xs\\.cc',
      '笔趣阁',
      '请记住本书首发域名[^\\n<>]{0,40}',
      '手机版阅读网址[^\\n<>]{0,40}',
      '记住手机版网址[^\\n<>]{0,40}',
      // 引流标记行: "******后面还有N个字内容被隐藏了******"(两侧星号一并清)
      '\\*+后面还有\\d+个字内容被隐藏了\\*+',
      '点击【这里】查看隐藏章节内容',
      '无需下载[^\\n<>]{0,30}继续阅读',
      '如被转码请用浏览器访问[^\\n<>]{0,40}',
      '如果你访问[^\\n<>]{0,100}',
      '请到搜索区搜索《[^》\\n<>]{0,40}》',
      '新站点看小说永久免费[^\\n<>]{0,40}',
      '请务必收藏好[^\\n<>]{0,10}',
      '本章未完[^\\n<>]{0,40}点击下一页继续阅读',
      '第\\(\\d+/\\d+\\)页',
      '：。手机',
      // 残余星号跑(标记行清掉后的 ****** 尾巴; 正文 4 连星极罕见)
      '\\*{4,}',
    ],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'],
    normalize: true,
    plainText: false,
    // 短章节标记: 正文 <500 字标 truncated, 增量重采优先覆盖(m 站分页合并后
    // 多数章 2000+ 字; 引流截断章 ~2000 字也不误标)
    minChapterTextLength: 500,
  },
}

// ============================================================
// 注册表: 内置规则 / 内置站点
// ============================================================
export interface BuiltinRuleDef {
  family: BuiltinFamily
  name: string
  /** 描述正文(版本标记由同步逻辑自动追加, 此处不要手写「[内置规则 vN]」) */
  description: string
  config: BuiltinRuleConfig
}

export const BUILTIN_RULES: readonly BuiltinRuleDef[] = [
  {
    family: 'aaawz',
    name: AAAWZ_MAIN_RULE_NAME,
    description: 'aaawz.cc 采集(字体反爬攻克版,HTTP+lz-string)。list=api-list(lz-string自动解码,siteid逐书提取→bookUrl模板); book=api-info-{tid}-{siteid}(fullflag→完结状态); toc=api-chapterlist(动态字体映射); content=api-chapter(lz-string正文+响应独立字体映射); search=POST api-search(multipart表单)。siteid写死会让非17子库书全部返回业务错误。',
    config: AAAWZ_MAIN,
  },
  ...AAAWZ_SOURCES.map((src) => ({
    family: 'aaawz' as const,
    name: `AAA小说(www.aaawz.cc)·${src.name}`,
    description: `aaawz 子库 siteid=${src.siteid}(${src.name}) 专用规则: 同一 api-list-{page} 端点按 siteid 过滤, 仅采本子库书籍(${src.desc})。四段配置同主规则(字体反爬/lz-string/独立字体映射), 增量重采短章节(<500字)。`,
    config: buildAaawzSourceRule(src.siteid),
  })),
  {
    family: 'ijjxs',
    name: '久久小说下载网(www.ijjxsxzw.com)·全站列表采集',
    description: '久久小说下载网 Jieqi CMS 采集规则。list=listinfo分页(c_0全分类,改c_{N}采特定分类); book=/txt/{id}.html(regex提取title/author/category/status); toc=/read/{id}/(.chapter-list li a); content=/read/{id}/{cid}.html(.view_content正文)。无字体反爬,标准HTML。启用短章节(<500字)标记+同书变体去重(titleKey)。',
    config: IJJXS,
  },
  {
    family: 'blqiuge',
    // 与 ensure-seeded 历史种子规则同名 → 首次同步自动收编(旧无标记规则升级打标)
    name: '笔趣阁(www.blqiuge.cc)·首页最近更新采集',
    description: 'blqiuge.cc(顶点小说网克隆) 首页「最近更新」模块采集。list=首页.up .l.bd li(.s1分类/.s2书链/.s3最新章/.s4作者); book=og:novel meta(GBK自动转码); toc=.listmain dd a(章节链改写为m站同ID页); content=m.blqiuge.cc #chaptercontent(章内分页_2/_3合并,截断比www少;残余引流114xs.cc由广告规则清洗)。短章节(<500字)标记+增量重采。',
    config: BLQ,
  },
]

export interface BuiltinSiteDef {
  family: BuiltinFamily
  domain: string
  name: string
  title: string
  description: string
  keywords: string
}

export const BUILTIN_SITES: readonly BuiltinSiteDef[] = [
  {
    family: 'aaawz',
    domain: 'www.aaawz.cc',
    name: 'AAA小说(3A小说网)',
    title: 'AAA小说_3A小说网',
    description: 'Vue SPA + lz-string API + 字体字形交换(字体反爬已攻克)',
    keywords: '小说,3A小说网,AAA小说',
  },
  {
    family: 'ijjxs',
    domain: 'www.ijjxsxzw.com',
    name: '久久小说下载网',
    title: '久久小说下载网-txt小说下载-全本txt电子书资源免费下载',
    description: '久久小说下载网 1:1 复刻主题·覆盖穿越/重生/都市/玄幻等主流分类·在线阅读与TXT免费下载',
    keywords: '小说下载,txt下载,全本小说,电子书,久久小说',
  },
  {
    family: 'blqiuge',
    domain: 'www.blqiuge.cc',
    name: '笔趣阁(顶点小说网)',
    title: '笔趣阁_顶点小说网_圣墟最新章节免费阅读',
    description: '笔趣阁顶点小说网·最近更新小说免费在线阅读·玄幻/都市/穿越/修真全分类无弹窗阅读',
    keywords: '笔趣阁,顶点小说网,最近更新,免费小说,在线阅读',
  },
]

// ============================================================
// 同步实现
// ============================================================
export interface BuiltinSyncResult {
  created: string[]
  updated: string[]
  kept: string[]
}

/** 内置配置自检: 入库前过引擎同款解析器+正则防线, 代码缺陷启动即暴露(不阻断, 告警) */
function validateBuiltinConfig(def: BuiltinRuleDef): void {
  const issues = collectRegexIssues(def.config)
  if (issues.length > 0) {
    console.warn(`[builtin-rules] 规则「${def.name}」正则自检未通过: ${issues.map((i) => `${i.field} ${i.reason}`).join('; ')}`)
  }
  const parsed = parseRuleConfig(JSON.stringify(def.config))
  if (!parsed.list?.enabled || !parsed.book?.enabled || !parsed.toc?.enabled || !parsed.content?.enabled) {
    console.warn(`[builtin-rules] 规则「${def.name}」四段解析后存在缺段/未启用, 请检查配置结构`)
  }
}

async function doSync(family?: BuiltinFamily, onlyNames?: readonly string[]): Promise<BuiltinSyncResult> {
  const res: BuiltinSyncResult = { created: [], updated: [], kept: [] }
  const want = (def: { name?: string; family: BuiltinFamily }): boolean => {
    if (family && def.family !== family) return false
    if (onlyNames && def.name && !onlyNames.includes(def.name)) return false
    return true
  }

  // 1. 站点补缺: 只在域名缺失时创建, 绝不覆盖既有站点(主题/伪静态/TDK 属用户资产);
  //    站点无名称粒度, 按 family 过滤(建站是规则可用的前置, 补缺无副作用)
  for (const s of BUILTIN_SITES) {
    if (family && s.family !== family) continue
    const hit = await db.site.findUnique({ where: { domain: s.domain } })
    if (hit) continue
    await db.site.create({
      data: { domain: s.domain, name: s.name, title: s.title, description: s.description, keywords: s.keywords },
    })
    res.created.push(`${s.name}(站点)`)
  }

  // 2. 规则同步: 缺失补建 / 收编无标记历史规则 / 版本升级覆盖; 用户 enabled 开关永不动
  for (const def of BUILTIN_RULES) {
    if (!want(def)) continue
    const description = `${def.description}[内置规则 v${BUILTIN_VERSION}]`
    const config = JSON.stringify(def.config)
    const hit = await db.rule.findFirst({ where: { name: def.name }, orderBy: { createdAt: 'asc' } })
    if (!hit) {
      validateBuiltinConfig(def)
      await db.rule.create({ data: { name: def.name, description, config, enabled: true } })
      res.created.push(def.name)
      continue
    }
    if (builtinVersionOf(hit.description) >= BUILTIN_VERSION) {
      res.kept.push(def.name)
      continue
    }
    validateBuiltinConfig(def)
    await db.rule.update({ where: { id: hit.id }, data: { config, description } })
    res.updated.push(def.name)
  }

  return res
}

let syncing = new Map<string, Promise<BuiltinSyncResult>>()

/**
 * 内置规则固化同步(幂等, 可安全反复调用):
 *   family    不传 = 全部族(启动链路); 传 = 仅同步该族
 *   onlyNames 再过滤仅同步指定名称的规则(脚本薄封装用; 站点仍按 family 补缺)
 */
export function ensureBuiltinRules(family?: BuiltinFamily, onlyNames?: readonly string[]): Promise<BuiltinSyncResult> {
  const key = `${family ?? 'all'}|${onlyNames ? onlyNames.slice().sort().join(',') : '*'}`
  const hit = syncing.get(key)
  if (hit) return hit
  const p = doSync(family, onlyNames).finally(() => syncing.delete(key))
  syncing.set(key, p)
  return p
}
