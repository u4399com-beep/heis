// 种子脚本: 瀚海书阁 (www.ingml.cc) Tailwind 双模式 直连 SSR 采集规则
// 用法: bun run scripts/seed-rule-ingml.ts
// 侦察结论(实测 curl 2025, 用户提供的 ingml.cc 结构修正):
//  - 直连无防护 UTF-8 SSR Tailwind 站, 亮暗双模式 (dark: false 默认亮, 但 vars 适配暗色)
//  - 四层:
//    * 列表 = 分类页 /lists/{catId}.html(catId 18~35): #novel-list > div 卡片,
//      每卡 h3.text-base 书名 / p.text-gray-500 作者(剥 "作者：" 前缀) /
//      img 封面 / div.mt-2 span:first-child 分类 / div.mt-2 span:last-child 状态 /
//      div.line-clamp-2 简介 / onclick="window.open('/novel/{id}.html','_blank')" → bookUrl
//    * 书籍页 = /novel/{id}.html: og:title/og:image/og:description meta 全套 +
//      h1+div span:first-child a 作者 / span:nth-child(2) a 分类 + span.bg-green-100/bg-yellow-100 状态
//      (实测无 og:novel:*, 用 og:title + og:description + og:image 兜底)
//    * 目录 = 同书籍页内嵌 #chapter-list a.chapter-item(全量单页, span 标题 + href)
//    * 正文 = /book/{bookId}/{hash}.html: .read-content.j_readContent html(<p>+<br>) +
//      .text-head h3.j_chapterName 章名; 每章独立页(无章内分页), 翻页关闭
//      注意: 章名是 h3.j_chapterName(非 h1), .text-wrap data-nurl 含下一章 URL
//  - 搜索 = /home/search/index.html?keyword={kw}(GET, 与列表同卡片结构)
//  - 测试探针(实测可达): list=奇幻玄幻第1页(18.html, 10本) / book=toc=佣兵天下(2443, 51章) /
//    content=第五章 幻兽骑士(book/2437/8eb1bbcfd8e5b.html, 3758字符)
const BASE = 'http://localhost:3000'

const PROBE = {
  list: 'https://www.ingml.cc/lists/18.html',
  book: 'https://www.ingml.cc/novel/2443.html', // 佣兵天下(全五册)
  toc: 'https://www.ingml.cc/novel/2443.html',
  content: 'https://www.ingml.cc/book/2437/8eb1bbcfd8e5b.html', // 第五章 幻兽骑士
}

interface RuleSeed {
  name: string
  description: string
  enabled: boolean
  config: unknown
}

const rule: RuleSeed = {
  name: '瀚海书阁(www.ingml.cc)·Tailwind双模式直连采集',
  description:
    'ingml.cc 直连无防护 UTF-8 SSR Tailwind站。列表=/lists/{id}.html #novel-list>div卡片(onclick提取bookUrl+img封面+h3书名+p作者+span分类/状态+div简介) / 书籍页=/novel/{id}.html og:title/og:image/og:description meta+h1+a作者+span分类+span状态+阅读量 / 目录=同书籍页 #chapter-list a.chapter-item / 正文=/book/{id}/{hash}.html .read-content.j_readContent p, 翻页关闭(每章独立页) / 搜索=/home/search/index.html?keyword=。',
  enabled: true,
  config: {
    list: {
      enabled: true,
      urlTemplate: 'https://www.ingml.cc/lists/18.html', // 奇幻玄幻
      itemSelector: { type: 'css', expression: '#novel-list > div' },
      fields: {
        name: { type: 'css', expression: 'h3.text-base', attr: 'text' },
        // 卡片用 onclick="window.open('/novel/{id}.html', '_blank')" 跳转, 提取首捕获组
        bookUrl: { type: 'regex', expression: "window\\.open\\('([^']+)'", attr: '1' },
        author: {
          type: 'css', expression: 'p.text-gray-500', attr: 'text',
          replaceFrom: '作者：', replaceTo: '',
        },
        cover: { type: 'css', expression: 'img', attr: 'src' },
        // div.mt-2 下两枚 span: 首个=分类, 末个=状态
        category: { type: 'css', expression: 'div.mt-2 span:first-child', attr: 'text' },
        status: { type: 'css', expression: 'div.mt-2 span:last-child', attr: 'text' },
        intro: { type: 'css', expression: 'div.line-clamp-2', attr: 'text' },
      },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'css', expression: 'meta[property="og:title"]', attr: 'content' },
        // h1 后 div 第1个 span 内 a = 作者
        author: { type: 'css', expression: 'h1 + div span:first-child a', attr: 'text' },
        // h1 后 div 第2个 span 内 a = 分类(序号 nth-child 修正: a 的父是 span, 故先 span:nth-child 再下钻 a)
        category: { type: 'css', expression: 'h1 + div span:nth-child(2) a', attr: 'text' },
        cover: { type: 'css', expression: 'meta[property="og:image"]', attr: 'content' },
        intro: { type: 'css', expression: 'meta[property="og:description"]', attr: 'content' },
        // 状态: bg-green-100=已完结 / bg-yellow-100=连载中
        status: { type: 'css', expression: 'span.bg-green-100, span.bg-yellow-100', attr: 'text' },
      },
    },
    toc: {
      enabled: true,
      // 目录内嵌书籍页: itemSelector 钉在 a.chapter-item 上, 字段 'a' 依赖引擎
      // "容器项独立重解析后根级自匹配"语义(scope$=load(item.html) 时 $('a') 命中根 a)
      itemSelector: { type: 'css', expression: '#chapter-list a.chapter-item' },
      fields: {
        title: { type: 'css', expression: 'span', attr: 'text' },
        url: { type: 'css', expression: 'a', attr: 'href' },
      },
      pagination: { enabled: false, maxPages: 20, joinWith: '' },
    },
    content: {
      enabled: true,
      fields: {
        // 章名 h3.j_chapterName(实测非 h1)
        title: { type: 'css', expression: '.text-head h3', attr: 'text' },
        content: { type: 'css', expression: '.read-content.j_readContent', attr: 'html' },
      },
      // 每章独立页(.text-wrap data-nurl 含下一章 URL, 是下一章非章内分页), 翻页关闭防多章并一章
      pagination: { enabled: false, maxPages: 10, joinWith: '<br/>' },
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
      adPatterns: [
        '瀚海书阁[^<>]*',
        'ingml\\.cc\\S*',
        '记住域名[^<>]*',
        '无弹窗[^<>]*',
        '最新章节[^<>]*',
        '完整章节[^<>]*',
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

  console.log('== ingml.cc 四段测试 ==')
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
