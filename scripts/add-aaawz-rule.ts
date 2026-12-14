#!/usr/bin/env bun
// 添加/更新 AAA小说(www.aaawz.cc) 采集规则 — HTTP+lz-string 版(不依赖浏览器渲染列表)
// 反爬体系: Vue SPA(hash路由) + lz-string API压缩 + 字体字形交换 + 动态字符替换
// 攻克: list/book/toc 用 HTTP + api-list/api-info/api-chapterlist(parseJsonBody 自动 lz-string 解码);
//   content 用 api-chapter HTTP(JSON) + 响应独立字体映射表还原真实字(与 toc 字体不同!);
//   search 用 POST /api-search multipart 表单(引擎 curl 链兜底 TLS 指纹拦截)
import { db } from '../src/lib/db'

const AAAWZ_RULE = {
  list: {
    enabled: true,
    // api-list-{page}: lz-string compressToBase64 编码的 JSON 数组(parseJsonBody 自动解码)
    // 解码后字段: tid(书ID), siteid(站点子库ID!每本书不同: 17/8/21/1/10/3/9/22/2/6/35...),
    //   articlename(书名), author, intro, imgurl(封面), chapters(章节数)
    // ⚠️ siteid 必须从列表项提取后传入 bookUrl 模板 —— 写死任意值(如 17)会让其它子库
    //   的书全部返回 {"error":"获取数据失败"}(HTTP 200 但无任何书籍字段, 实测 siteid=17
    //   只有 4/16 本书可采; 修正后 16/16)
    urlTemplate: 'https://www.aaawz.cc/api-list-{page}',
    itemSelector: { type: 'json', expression: '.' },  // 根数组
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
      // 完结标志: fullflag=1 → 完结(采样实测: fullflag=1 全是完本书, 如遮天/龙族/
      // 吞噬星空, lastchapter 为尾声/大结局/完本感言; =0 落空走简介/末章启发式)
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
      //  toc 字体映射表对浏览器渲染正文失效 —— 实测正文字符全部错配)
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
    enabled: true,
    // 单本模式书名搜索(对标关关 NovelSearchUrl): POST /api-search multipart 表单
    // (playwright 实录: keyword/page/size 三字段, 响应 lz-string 压缩 JSON
    // {code,msg,data:{books:[{tid,siteid,articlename(<em>高亮),author,lastchapter}]}})。
    // 裸 fetch POST 被 TLS 指纹拦截(实测超时) → 引擎 curl 链(-F)兜底
    urlTemplate: 'https://www.aaawz.cc/api-search',
    method: 'POST',
    bodyFields: { keyword: '{keyword}', page: '1', size: '10' },
    // 结果数组定位 + 辅助字段(tid/siteid) → const 模板合成 api-info 书籍页 URL
    resultSelector: { type: 'json', expression: 'data.books' },
    resultFields: {
      tid: { type: 'json', expression: 'tid' },
      siteid: { type: 'json', expression: 'siteid' },
    },
    resultUrl: { type: 'const', expression: 'https://www.aaawz.cc/api-info-{tid}-{siteid}?format=g2' },
    // articlename 带 <em> 关键词高亮标签 → stripTags 剥离后用于精确匹配
    resultTitle: { type: 'json', expression: 'articlename', stripTags: true },
  },
  // engine=auto: aaawz 按 TLS 指纹/IP 频率间歇性拦截脚本流量(实测裸 fetch ECONNRESET,
  // 封锁窗口期连接全灭) —— HTTP 失败后自动升级 browser: fetcher.renderWithBrowser 已
  // 适配纯 JSON API 响应(contentType 嗅探 → 页面同源 fetch 回传原始体, 绕开 Chromium
  // <pre> 包裹)。
  // relayTransport=true: 引擎跑在 node 运行时(next dev)时 undici/OpenSSL TLS 指纹被
  // 站点限流层区别对待(实测: 同 URL 同头组, node-undici 恒 {"error":"1"} 业务错误,
  // bun 直抓 DATA) —— HTTP 请求交 bun 中继桥(mini-services/fetch-relay:3011)代发,
  // 桥不在时自动降级 native 链(需先启动: bun mini-services/fetch-relay)。
  // noCurlFallback=true: curl 传输(OpenSSL 指纹)同样被限流层恒拒, 兜底只会把错误体当
  // 成功喂入重试链, 整链禁用。
  // retries=0(单轮): 站点限流对"突发连发"极敏感(实测 6 请求/12s 脉冲即触发 error:1,
  // 单请求/45s 持续放行) —— fetchPage 内多层重试挤同一窗口只会加深封锁, 改由 runner 层
  // 跨窗口重试(书籍页 30s×3轮 / 目录页 20s×3轮, 间隔拉到限流窗口外)承担恢复。
  // 已知降级: search 段 POST 表单依赖 curl 链, relayTransport 下走桥内 bun fetch POST
  // FormData(实测可用), HTTP 全败时搜索回退用户输入的 bookUrl 原值
  fetch: { engine: 'auto', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 30000, retries: 0, noCurlFallback: true, relayTransport: true },
  clean: {
    removeSelectors: ['.top-nav', '.touch-areas', 'button', 'script', 'style', 'iframe'],
    adPatterns: [],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'],
    normalize: true,
    // 字体反爬还原: 字符"蛐"(字形"分") → 真实字"分"
    fontMapFile: 'scripts/aaawz-font-map.json',
    // 短章节标记: 正文 <500 字标 contentStatus='truncated', 增量更新时优先重采覆盖
    // (源站部分章节初期可能内容不全/被截断, 后续补全后增量重采可恢复)
    minChapterTextLength: 500,
    // 鉴黄守卫: 书名+简介+正文检测非法色情内容, 命中拒绝采集(书级跳过/章级清空标blocked)
    // aaawz 聚合多子库内容, 部分子库可能混入擦边/色情小说, 入口即拦截不入库
    // 鉴黄守卫已全局关闭(2026-12 用户指令): 需要时把 enabled 改回 true
    contentGuard: { enabled: false, threshold: 3, sampleContentLength: 3000 },
  },
}

async function main() {
  let site = await db.site.findFirst({ where: { domain: 'www.aaawz.cc' } })
  if (!site) {
    site = await db.site.create({ data: { domain: 'www.aaawz.cc', name: 'AAA小说(3A小说网)', title: 'AAA小说_3A小说网', description: 'Vue SPA + lz-string API + 字体字形交换(字体反爬已攻克)', keywords: '小说,3A小说网,AAA小说' } })
  }
  console.log('站点:', site.name, site.id)

  const desc = 'aaawz.cc 采集(字体反爬攻克版,HTTP+lz-string)。list=api-list(lz-string自动解码,parseJsonBody兜底,siteid逐书提取→bookUrl模板); book=api-info-{tid}-{siteid}(lz-string,fullflag→完结状态; siteid写死会让非17子库书全部返回业务错误); toc=api-chapterlist(标准JSON,动态字体映射); content=api-chapter(lz-string正文+响应独立字体映射,逐响应生成); search=POST api-search(multipart表单,curl链兜底TLS指纹拦截)。tid从api-list字段提取(不依赖封面图加载)。'
  const existing = await db.rule.findFirst({ where: { name: 'AAA小说(www.aaawz.cc)·首页列表采集' } })
  if (existing) {
    await db.rule.update({ where: { id: existing.id }, data: { config: JSON.stringify(AAAWZ_RULE), description: desc } })
    console.log('规则已更新:', existing.id)
  } else {
    const r = await db.rule.create({ data: { name: 'AAA小说(www.aaawz.cc)·首页列表采集', description: desc, config: JSON.stringify(AAAWZ_RULE) } })
    console.log('规则已创建:', r.id)
  }
  console.log('完成')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
