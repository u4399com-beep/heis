// 种子脚本: 金银小说网 (www.fdxrz.com) legado 书源格式转换 直连 SSR 采集规则
// 用法: bun run scripts/seed-rule-fdxrz.ts
// 侦察结论(legado 书源 shuyuan-api 81b68e2f-b84b-4cba-b667-19899fae1a2d 转换 + 实测 curl 2025):
//  - 直连 Cloudflare 可过, UTF-8 SSR; legado 书源原含 @js 规则, heis 不支持 js 故转 CSS/正则
//  - 重要修正: legado 原 ruleSearch.bookList=class.col-md-10 仅适用于搜索结果页(POST /search),
//    发现页 /shuku/{cat}/update/{page}/ 实际是 <table class=mytable> 的 tr>td 表格布局(无 .col-md-10);
//    故 list 段使用 td:first-child 抓首列书名+书籍页 URL, 其他字段(作者/最新章/状态)由书籍页 og:novel:* 兜底
//  - 四层:
//    * 列表 = 书库 /shuku/update/{page}/: .mytable table, 每页 20 本, 首列 td:first-child a 书名+href;
//      (legado 原 .col-md-10 卡片选择器仅在搜索页 /search POST 可用, 发现页为 table 布局)
//    * 书籍页 = /jinyin/{id}.html: og:novel:book_name/author/category/status + og:image +
//      og:description + og:novel:latest_chapter_name meta 全套(注意 latest_chapter_name 键)
//      + 页面正则字数:字数：(\S+)(未配置, heis FieldRule 无"页面 text"模式)
//    * 目录 = #list-chapterAll dd a 全量(568 章实测单页, 无翻页)
//    * 正文 = /jinyin/{bid}/{cid}.html: #htmlContent p 段落;
//      章内分页 linkNext href, 仅匹配 _[0-9A-Za-z]+\.html 后缀(章内分页判定, 防尾页 linkNext
//      指向书籍页 /jinyin/{id}.html 被误派作下一页拼接)
//      legado 原 @js 行级广告过滤转换为 clean.adPatterns 行级正则过滤
//  - 搜索 = POST /search body keyword+page(UTF-8), legado 源 searchUrl 已记录, 搜索结果页走
//    .col-md-10 卡片(本规则 list 段选择 table 布局走发现页, 搜索页选择器转换另设他规则)
//  - 测试探针(实测可达): list=最近更新第1页(/shuku/update/1/, 20本) / book=toc=斗罗(1204382, 568章) /
//    content=第568章(1204382/263532083, 4页 27059字符)
const BASE = 'http://localhost:3000'

const PROBE = {
  list: 'https://www.fdxrz.com/shuku/update/1/',
  book: 'https://www.fdxrz.com/jinyin/1204382.html', // 斗罗:武魂嫁衣诡帝
  toc: 'https://www.fdxrz.com/jinyin/1204382.html',
  content: 'https://www.fdxrz.com/jinyin/1204382/263532083.html', // 第568章(4页)
}

interface RuleSeed {
  name: string
  description: string
  enabled: boolean
  config: unknown
}

const rule: RuleSeed = {
  name: '金银小说网(www.fdxrz.com)·legado书源转换·og:novel meta采集',
  description:
    'fdxrz.com 直连 Cloudflare 可过, UTF-8 SSR, legado 书源格式转换(原 @js 规则降级 CSS/正则, 搜索页 .col-md-10 选择器不适用发现页改 td:first-child)。列表=书库 /shuku/update/{page}/ .mytable table 首列 td:first-child a(20本/页, 其他字段由书籍页兜底) / 书籍页 og:novel:* meta 全套(注意 latest_chapter_name 键)+字数正则 / 目录=#list-chapterAll dd>a 全量(568章实测) / 正文=#htmlContent p, 章内分页 linkNext 仅匹配 _xx.html 后缀(防尾页指向书籍页) / 搜索=POST /search keyword+page。',
  enabled: true,
  config: {
    list: {
      enabled: true,
      urlTemplate: 'https://www.fdxrz.com/shuku/update/{page}/',
      // 重要: legado 原 ruleSearch.bookList=class.col-md-10 仅适用于搜索结果页; 发现页 /shuku/*
      // 为 <table class=mytable> 布局(无 .col-md-10), 改用 td:first-child 抓首列书名+href
      // (cheerio 解析无 tbody 时 $('tr') 选择器诡零命中, $('td:first-child') 稳)
      itemSelector: { type: 'css', expression: 'td:first-child' },
      fields: {
        name: { type: 'css', expression: 'a', attr: 'text' },
        bookUrl: { type: 'css', expression: 'a', attr: 'href' },
        // 作者/最新章/状态在后续 td 列(cheerio 无父级兄弟下钻支持), 由书籍页 og:novel:* 兜底
      },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'css', expression: 'meta[property="og:novel:book_name"]', attr: 'content' },
        author: { type: 'css', expression: 'meta[property="og:novel:author"]', attr: 'content' },
        category: { type: 'css', expression: 'meta[property="og:novel:category"]', attr: 'content' },
        cover: { type: 'css', expression: 'meta[property="og:image"]', attr: 'content' },
        intro: { type: 'css', expression: 'meta[property="og:description"]', attr: 'content' },
        latestChapter: { type: 'css', expression: 'meta[property="og:novel:latest_chapter_name"]', attr: 'content' },
        // 状态: og:novel:status (实测 fdxrz 该 meta 值含前后空白 " 连载中 ", cleaner 自动 trim)
        status: { type: 'css', expression: 'meta[property="og:novel:status"]', attr: 'content' },
        // legado 原 wordCount 用 @js 正则字数：(\S+); heis FieldRule 无"页面 text"模式, 略
      },
    },
    toc: {
      enabled: true,
      // legado 原 chapterList = id=list-chapterAll@tag.dd@tag.a; heis 转 #list-chapterAll dd a
      itemSelector: { type: 'css', expression: '#list-chapterAll dd a' },
      fields: {
        title: { type: 'css', expression: 'a', attr: 'text' },
        url: { type: 'css', expression: 'a', attr: 'href' },
      },
      pagination: { enabled: false, maxPages: 20, joinWith: '' },
    },
    content: {
      enabled: true,
      fields: {
        content: { type: 'css', expression: '#htmlContent', attr: 'html' },
      },
      // 章内分页: linkNext href 仅匹配 _[0-9A-Za-z]+\.html 后缀(章内分页判定),
      // 防止尾页 linkNext 指向书籍页 /jinyin/{id}.html 被误派作下一页拼接(实测 4 页过线)
      pagination: {
        enabled: true,
        nextLink: { type: 'regex', expression: 'id="linkNext"[^>]*href="([^"]+_[0-9A-Za-z]+\\.html)"', attr: '1' },
        maxPages: 10,
        joinWith: '<br/>',
      },
    },
    fetch: {
      engine: 'auto',
      uaMode: 'desktop',
      timeout: 20000,
      retries: 2,
      referer: true,
      refererChain: true,
      autoCookie: true,
      browserFallbackStatus: [403, 412, 429, 503],
    },
    clean: {
      removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'],
      // legado 原 ruleContent @js 行级广告过滤转换为 clean.adPatterns 行级正则过滤
      adPatterns: [
        '提醒您[^<>]*',
        '最新章节[^<>]*',
        '金银[^<>]*',
        '修复[^<>]*',
        '域名[^<>]*',
        '记住[^<>]*',
        '牢记[^<>]*',
        '金银小说[^<>]*',
        '首发[^<>]*',
        '无弹窗[^<>]*',
        '完整章节[^<>]*',
        '如章节缺失[^<>]*',
        '阅#读#模#式[^<>]*',
        '你看#到的[^<>]*',
        '推荐他的其他作品[^<>]*',
        '记住域名[^<>]*',
        '全网首发无弹窗[^<>]*',
        '网址：/book/[^<>]*',
        '讨论本书[^<>]*',
        '听说[^<>]*',
        '运气[^<>]*',
        '幸运[^<>]*',
        '\\(请来[^<>]*',
        '（请来[^<>]*',
        '(www\\.)?[a-z0-9-]+\\.(com|net|cc|org|info|top|xyz|vip|site)(\\/\\S*)?',
        '本章未完.*?点击下一页继续阅读',
      ],
      whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
      normalize: true,
      plainText: false,
    },
  },
}

// ---------- 四段测试 ----------
interface TestResp {
  ok: boolean
  message?: string
  data?: Record<string, unknown>
}

async function testSection(section: string, url: string, ruleSection: unknown, extra: Record<string, unknown> = {}): Promise<Record<string, any> | null> {
  const t0 = Date.now()
  const res = await fetch(`${BASE}/api/admin/rules/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      section, url, rule: ruleSection,
      fetch: (rule.config as Record<string, unknown>).fetch,
      clean: (rule.config as Record<string, unknown>).clean,
      ...extra,
    }),
  })
  const json = (await res.json()) as TestResp
  const ms = Date.now() - t0
  if (!json.ok) {
    console.log(`  [${section}] ❌ ${json.message} (${ms}ms)`)
    return null
  }
  const d = json.data as Record<string, any>
  if (section === 'list') {
    console.log(`  [list] ✅ engine=${d.engine} count=${d.count} ${d.ms}ms`)
    for (const it of (d.sample || []).slice(0, 2)) console.log('    ', JSON.stringify(it).slice(0, 150))
  } else if (section === 'book') {
    console.log(`  [book] ✅ engine=${d.engine} ${d.ms}ms fields=${JSON.stringify(d.fields).slice(0, 260)}`)
  } else if (section === 'toc') {
    console.log(`  [toc] ✅ engine=${d.engine} count=${d.count} pages=${d.pages} ${d.ms}ms`)
    for (const it of (d.sample || []).slice(0, 2)) console.log('    ', JSON.stringify(it).slice(0, 130))
  } else {
    console.log(`  [content] ✅ engine=${d.engine} pages=${d.pages} raw=${d.rawLength} clean=${d.cleanedLength} ${d.ms}ms`)
    console.log('    text:', JSON.stringify((d.cleanedText || '').slice(0, 120)))
  }
  return d
}

async function main() {
  const cfg = rule.config as Record<string, any>
  let allPass = true

  console.log('== fdxrz.com 四段测试 ==')
  const list = await testSection('list', PROBE.list, cfg.list)
  if (!list || (list.count as number) < 10) allPass = false

  const book = await testSection('book', PROBE.book, cfg.book)
  if (!book || !book.fields || !(book.fields as Record<string, string>).name) allPass = false

  const toc = await testSection('toc', PROBE.toc, cfg.toc)
  if (!toc || (toc.count as number) < 50) { allPass = false; console.log('  !! toc<50 未过线') }

  const content = await testSection('content', PROBE.content, cfg.content)
  if (!content || (content.cleanedLength as number) < 2000) { allPass = false; console.log('  !! content<2000 未过线') }

  // 幂等入库: 同名规则(含历史重复)全部先删后建
  const listRes = await fetch(`${BASE}/api/admin/rules?take=100`)
  const listJson = (await listRes.json()) as { ok: boolean; data?: { id: string; name: string }[] | { rules?: { id: string; name: string }[] } }
  const raw = Array.isArray(listJson.data) ? listJson.data : (listJson.data as { rules?: { id: string; name: string }[] })?.rules || []
  const duplicates = raw.filter((r) => r.name === rule.name)
  for (const d of duplicates) {
    const del = await fetch(`${BASE}/api/admin/rules/${d.id}`, { method: 'DELETE' })
    const delJson = (await del.json()) as { ok: boolean }
    console.log('旧规则已删除:', d.id, delJson.ok)
  }
  const res = await fetch(`${BASE}/api/admin/rules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(rule),
  })
  const json = (await res.json()) as { ok: boolean; data?: { id?: string }; message?: string }
  console.log('入库结果:', json.ok ? `OK id=${json.data?.id}` : json.message)
  if (!json.ok) process.exit(1)

  console.log(allPass ? '✅ 四段测试全部过线(list≥10, toc≥50, content≥2000)' : '❌ 存在未过线段落, 见上方日志')
  if (!allPass) process.exit(2)
}

if (import.meta.main) main().catch((e) => { console.error(e); process.exit(1) })

export {}
