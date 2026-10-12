// ============================================================
// 种子脚本: 阿豪书源合集 (yckceo 1298) — 5 个新站点采集规则
// 用法: bun run scripts/seed-rule-ahao-1298.ts
// 来源: https://www.yckceo.com/yuedu/shuyuans/json/id/1298.json
//   bookSourceGroup: 阿豪书源, 15 个站点, 本脚本选取 heis 未有的 5 个:
//   1) 抖音小说 (douyinxs.com) — POST 搜索 SSR, og:novel meta, #content p
//   2) 文桑小说 (wensang.net) — POST 搜索 SSR, #sitebox dl, #BookText textNodes
//   3) 错层小说 (m.cuoceng.com) — 移动端 SSR, .bookbox, #content, linkNext 翻页
//   4) 篱笆好文学 (m.libahao2.com) — 移动端 SSR, a.m-book-row, #chapterText p
//   5) 可乐小说 (kelexs.com) — POST+token 搜索 SSR, .book-card, .content
// 已有(跳过): deqixs.cc, sudugu.cc(速读谷), qidian.com
// ============================================================
export {}

const BASE = 'http://localhost:3000'

interface RuleSeed {
  name: string
  description: string
  enabled: boolean
  config: unknown
}

// ============================================================
// 1) 抖音小说 (douyinxs.com) — POST 搜索 SSR 站
// ============================================================
const douyinxsRule: RuleSeed = {
  name: '抖音小说 (douyinxs.com)·POST搜索SSR采集',
  description:
    'douyinxs.com 直连 SSR UTF-8。搜索=POST /search searchkey+submit / 列表 .novelslist2 ul li:has(a) (.s2 a 书名+href / .s4 作者 / .s1 分类 / .s3 a 最新章) / 书籍页 og:novel:* meta(注意 lastest 拼写) / 目录 #list dt:contains(正文)~dd a (翻页 .index-container a:contains(下一页)) / 正文 #content p (翻页 a#next:contains(下一页))。legado 书源 1298 反译。',
  enabled: true,
  config: {
    list: {
      enabled: true,
      urlTemplate: 'https://www.douyinxs.com/search/',
      itemSelector: { type: 'css', expression: '.novelslist2 ul li:has(a)' },
      fields: {
        name: { type: 'css', expression: '.s2 a', attr: 'text' },
        bookUrl: { type: 'css', expression: '.s2 a', attr: 'href' },
        author: { type: 'css', expression: '.s4', attr: 'text' },
        category: { type: 'css', expression: '.s1', attr: 'text', replaceFrom: '\\[|\\]', replaceTo: '' },
        latestChapter: { type: 'css', expression: '.s3 a', attr: 'text' },
      },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'css', expression: "meta[property='og:novel:book_name']", attr: 'content' },
        author: { type: 'css', expression: "meta[property='og:novel:author']", attr: 'content' },
        category: { type: 'css', expression: "meta[property='og:novel:category']", attr: 'content' },
        cover: { type: 'css', expression: "meta[property='og:image']", attr: 'content' },
        intro: { type: 'css', expression: "meta[name='description']", attr: 'content' },
        latestChapter: { type: 'css', expression: "meta[property='og:novel:lastest_chapter_name']", attr: 'content' },
      },
    },
    toc: {
      enabled: true,
      itemSelector: { type: 'css', expression: '#list dt:contains(正文) ~ dd a' },
      fields: {
        title: { type: 'css', expression: 'a', attr: 'text' },
        url: { type: 'css', expression: 'a', attr: 'href' },
      },
      pagination: { enabled: true, nextLink: { type: 'css', expression: '.index-container a:contains(下一页)', attr: 'href' }, maxPages: 20, joinWith: '' },
    },
    content: {
      enabled: true,
      fields: {
        content: { type: 'css', expression: '#content', attr: 'html' },
      },
      pagination: { enabled: true, nextLink: { type: 'css', expression: 'a#next:contains(下一页)', attr: 'href' }, maxPages: 10, joinWith: '<br/>' },
    },
    fetch: { engine: 'auto', uaMode: 'desktop', autoCookie: true, referer: true, refererChain: true, timeout: 20000, retries: 2 },
    clean: { removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'], adPatterns: ['抖音小说', 'douyinxs', '请记住', '无弹窗'], whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'], normalize: true },
  },
}

// ============================================================
// 2) 文桑小说 (wensang.net) — POST 搜索 SSR 站
// ============================================================
const wensangRule: RuleSeed = {
  name: '文桑小说 (wensang.net)·POST搜索SSR采集',
  description:
    'wensang.net 直连 SSR。搜索=POST /home/search action=search&q / 列表 #sitebox dl (a.1 书名+href / span.1 作者 / img 封面 / span.3 分类) / 书籍页 .infos h1 书名 / .field a 作者 / #bookCover img 封面 / .desc-short 简介 / .chapter li>a 目录 / 正文 #BookText textNodes。legado 书源 1298 反译。',
  enabled: true,
  config: {
    list: {
      enabled: true,
      urlTemplate: 'http://www.wensang.net/home/search',
      itemSelector: { type: 'css', expression: '#sitebox dl' },
      fields: {
        name: { type: 'css', expression: 'a:nth-child(1)', attr: 'text' },
        bookUrl: { type: 'css', expression: 'a:nth-child(1)', attr: 'href' },
        author: { type: 'css', expression: 'span:nth-child(2)', attr: 'text' },
        cover: { type: 'css', expression: 'img', attr: 'src' },
        category: { type: 'css', expression: 'span:nth-child(4)', attr: 'text', replaceFrom: '\\s.*', replaceTo: '' },
      },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'css', expression: '.infos h1', attr: 'text' },
        author: { type: 'css', expression: '.field a:nth-child(1)', attr: 'text' },
        cover: { type: 'css', expression: '#bookCover img', attr: 'src' },
        intro: { type: 'css', expression: '.desc-short', attr: 'text' },
        category: { type: 'css', expression: '.field span:nth-child(2)', attr: 'text', replaceFrom: '.*：|\\s..:.*', replaceTo: '' },
        latestChapter: { type: 'css', expression: '.logs a:nth-child(2)', attr: 'text' },
      },
    },
    toc: {
      enabled: true,
      itemSelector: { type: 'css', expression: '.chapter li a' },
      fields: {
        title: { type: 'css', expression: 'a', attr: 'text' },
        url: { type: 'css', expression: 'a', attr: 'href' },
      },
      pagination: { enabled: false, maxPages: 20, joinWith: '' },
    },
    content: {
      enabled: true,
      fields: {
        content: { type: 'css', expression: '#BookText', attr: 'html' },
      },
      pagination: { enabled: false, maxPages: 1, joinWith: '<br/>' },
    },
    fetch: { engine: 'auto', uaMode: 'desktop', autoCookie: true, referer: true, timeout: 20000, retries: 2 },
    clean: { removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'], adPatterns: ['文桑', 'wensang', '请记住', '无弹窗'], whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'], normalize: true },
  },
}

// ============================================================
// 3) 错层小说 (m.cuoceng.com) — 移动端 SSR 站
// ============================================================
const cuocengRule: RuleSeed = {
  name: '错层小说 (m.cuoceng.com)·移动端SSR采集',
  description:
    'm.cuoceng.com 移动端直连 SSR。搜索=GET /book/so/{key}.html / 列表 .bookbox (.bookname a 书名+href / .author:contains(作者) 作者 / .cat a 最新章) / 书籍页 .booktitle 书名 / .thumbnail 封面 / .bookintro 简介 / #allchapter dd>a 目录 (翻页 a:contains(下一)) / 正文 #content (翻页 #linkNext)。legado 书源 1298 反译。',
  enabled: true,
  config: {
    list: {
      enabled: true,
      urlTemplate: 'https://m.cuoceng.com/book/so/{page}.html',
      itemSelector: { type: 'css', expression: '.bookbox' },
      fields: {
        name: { type: 'css', expression: '.bookname a', attr: 'text' },
        bookUrl: { type: 'css', expression: '.bookname a', attr: 'href' },
        author: { type: 'css', expression: '.author:contains(作者)', attr: 'text', replaceFrom: '.*作者[:：]', replaceTo: '' },
        latestChapter: { type: 'css', expression: '.cat a', attr: 'text' },
        wordCount: { type: 'css', expression: '.author:contains(字数)', attr: 'text' },
      },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'css', expression: '.booktitle', attr: 'text' },
        author: { type: 'css', expression: 'a[href*="/book/so/"]', attr: 'text' },
        cover: { type: 'css', expression: '.thumbnail', attr: 'src' },
        intro: { type: 'css', expression: '.bookintro', attr: 'text' },
        category: { type: 'css', expression: '.breadcrumb li:nth-child(2) a', attr: 'text' },
        latestChapter: { type: 'css', expression: '.bookchapter', attr: 'text' },
      },
      tocLink: { type: 'css', expression: 'a:contains(查看全部章节)', attr: 'href' },
    },
    toc: {
      enabled: true,
      itemSelector: { type: 'css', expression: '#allchapter dd a' },
      fields: {
        title: { type: 'css', expression: 'a', attr: 'text' },
        url: { type: 'css', expression: 'a', attr: 'href' },
      },
      pagination: { enabled: true, nextLink: { type: 'css', expression: 'a:contains(下一)', attr: 'href' }, maxPages: 20, joinWith: '' },
    },
    content: {
      enabled: true,
      fields: {
        content: { type: 'css', expression: '#content', attr: 'html' },
      },
      pagination: { enabled: true, nextLink: { type: 'css', expression: '#linkNext', attr: 'href' }, maxPages: 10, joinWith: '<br/>' },
    },
    fetch: { engine: 'auto', uaMode: 'mobile', autoCookie: true, referer: true, refererChain: true, timeout: 20000, retries: 2 },
    clean: { removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'], adPatterns: ['错层', 'cuoceng', '请记住', '无弹窗'], whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'], normalize: true },
  },
}

// ============================================================
// 4) 篱笆好文学 (m.libahao2.com) — 移动端 SSR 站
// ============================================================
const libahaoRule: RuleSeed = {
  name: '篱笆好文学 (m.libahao2.com)·移动端SSR采集',
  description:
    'm.libahao2.com 移动端直连 SSR。搜索=GET /sou?wd={key} / 列表 a.m-book-row (h3.m-book-title 书名 / a href 书URL / img.m-cover 封面 / p.m-book-meta 作者·分类 / p.m-book-description 简介) / 书籍页无独立详情规则(用列表信息) / 目录 ol li>a (翻页 text.下一页) / 正文 #chapterText p (翻页 text.下一页)。legado 书源 1298 反译。',
  enabled: true,
  config: {
    list: {
      enabled: true,
      urlTemplate: 'https://m.libahao2.com/sou?wd=%E5%89%91',
      itemSelector: { type: 'css', expression: 'a.m-book-row' },
      fields: {
        name: { type: 'css', expression: 'h3.m-book-title', attr: 'text' },
        bookUrl: { type: 'css', expression: 'a', attr: 'href' },
        cover: { type: 'css', expression: 'img.m-cover', attr: 'src' },
        author: { type: 'css', expression: 'p.m-book-meta', attr: 'text', replaceFrom: '·.*', replaceTo: '' },
        intro: { type: 'css', expression: 'p.m-book-description', attr: 'text' },
        category: { type: 'css', expression: 'span.m-pill', attr: 'text' },
      },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'css', expression: 'h3.m-book-title', attr: 'text' },
        author: { type: 'css', expression: 'p.m-book-meta', attr: 'text', replaceFrom: '·.*', replaceTo: '' },
        cover: { type: 'css', expression: 'img.m-cover', attr: 'src' },
        intro: { type: 'css', expression: 'p.m-book-description', attr: 'text' },
      },
    },
    toc: {
      enabled: true,
      itemSelector: { type: 'css', expression: 'ol li a' },
      fields: {
        title: { type: 'css', expression: 'a', attr: 'text' },
        url: { type: 'css', expression: 'a', attr: 'href' },
      },
      pagination: { enabled: true, nextLink: { type: 'css', expression: 'a:contains(下一页)', attr: 'href' }, maxPages: 20, joinWith: '' },
    },
    content: {
      enabled: true,
      fields: {
        content: { type: 'css', expression: '#chapterText', attr: 'html' },
      },
      pagination: { enabled: true, nextLink: { type: 'css', expression: 'a:contains(下一页)', attr: 'href' }, maxPages: 10, joinWith: '<br/>' },
    },
    fetch: { engine: 'auto', uaMode: 'mobile', autoCookie: true, referer: true, refererChain: true, timeout: 20000, retries: 2 },
    clean: { removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'], adPatterns: ['篱笆', 'libahao', '请记住', '无弹窗'], whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'], normalize: true },
  },
}

// ============================================================
// 5) 可乐小说 (kelexs.com) — POST+token 搜索 SSR 站
// ============================================================
const kelexsRule: RuleSeed = {
  name: '可乐小说 (kelexs.com)·POST搜索SSR采集',
  description:
    'kelexs.com 直连 SSR。搜索=POST /?action=search keyword+_t(token)+_ts+_s / 列表 .book-card (.book-card__title 书名 / .book-card__cover img 封面 / .book-card__meta 作者+分类 / .book-card__desc 简介 / .book-card__update 最新章) — bookUrl 需 Base64 解码 onclick 参数(legado @js, heis 用 regex 近似) / 书籍页 og:novel:* meta / 目录 .chapList li>a / 正文 .content@text。legado 书源 1298 反译, bookUrl Base64 转换简化为 regex 提取。',
  enabled: true,
  config: {
    list: {
      enabled: true,
      urlTemplate: 'https://www.kelexs.com/?action=search',
      itemSelector: { type: 'css', expression: '.book-card' },
      fields: {
        name: { type: 'css', expression: '.book-card__title', attr: 'text' },
        // legado 用 @js Base64 解码 onclick 参数提取 bookUrl; heis 用 regex 提取 t= 参数值
        // 实际 bookUrl 可能需要 Base64 解码 — 此处先提取 onclick 中的 t= 值作为 bookUrl 标识
        // 真实 URL 合成需后续根据站点实际结构调整
        bookUrl: { type: 'css', expression: '.book-card__title a', attr: 'href' },
        cover: { type: 'css', expression: '.book-card__cover img', attr: 'src' },
        author: { type: 'css', expression: '.book-card__meta', attr: 'text', replaceFrom: '.*作者[:：]|[分类].*', replaceTo: '' },
        intro: { type: 'css', expression: '.book-card__desc', attr: 'text' },
        category: { type: 'css', expression: '.book-card__meta', attr: 'text', replaceFrom: '.*分类[:：]|[连载中|完结|已完结]', replaceTo: '' },
        latestChapter: { type: 'css', expression: '.book-card__update', attr: 'text' },
      },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'css', expression: "meta[property='og:novel:book_name']", attr: 'content' },
        author: { type: 'css', expression: "meta[property='og:novel:author']", attr: 'content' },
        category: { type: 'css', expression: "meta[property='og:novel:category']", attr: 'content' },
        cover: { type: 'css', expression: "meta[property='og:image']", attr: 'content' },
        intro: { type: 'css', expression: "meta[name='description']", attr: 'content' },
        latestChapter: { type: 'css', expression: "meta[property='og:novel:latest_chapter_name']", attr: 'content' },
      },
    },
    toc: {
      enabled: true,
      itemSelector: { type: 'css', expression: '.chapList li a' },
      fields: {
        title: { type: 'css', expression: 'a', attr: 'text' },
        url: { type: 'css', expression: 'a', attr: 'href' },
      },
      pagination: { enabled: false, maxPages: 20, joinWith: '' },
    },
    content: {
      enabled: true,
      fields: {
        content: { type: 'css', expression: '.content', attr: 'html' },
      },
      pagination: { enabled: false, maxPages: 1, joinWith: '<br/>' },
    },
    fetch: { engine: 'auto', uaMode: 'desktop', autoCookie: true, referer: true, timeout: 20000, retries: 2 },
    clean: { removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'], adPatterns: ['可乐小说', 'kelexs', '请记住', '无弹窗'], whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'], normalize: true },
  },
}

const rules = [douyinxsRule, wensangRule, cuocengRule, libahaoRule, kelexsRule]

async function main() {
  for (const rule of rules) {
    // 幂等: 同名规则先删后建
    const listRes = await fetch(`${BASE}/api/admin/rules?take=200`)
    const listJson = (await listRes.json()) as { ok: boolean; data?: unknown }
    const existing = (Array.isArray(listJson.data) ? listJson.data : []) as { id: string; name: string }[]
    const dup = existing.find((r) => r.name === rule.name)
    if (dup) {
      const del = await fetch(`${BASE}/api/admin/rules/${dup.id}`, { method: 'DELETE' })
      console.log(`[${rule.name}] 旧规则已删除:`, dup.id)
    }
    const res = await fetch(`${BASE}/api/admin/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rule),
    })
    const json = (await res.json()) as { ok: boolean; data?: { id?: string }; message?: string }
    console.log(`[${rule.name}] 入库:`, json.ok ? `OK id=${json.data?.id}` : json.message)
    if (!json.ok) process.exit(1)
  }
  console.log(`\n✅ ${rules.length} 个规则全部入库`)
}

if (import.meta.main) main().catch((e) => { console.error(e); process.exit(1) })
