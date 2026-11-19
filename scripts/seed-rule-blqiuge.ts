// ============================================================
// 种子脚本: 笔趣阁 (www.blqiuge.cc) GBK 编码直连 SSR 采集规则
// 用法: bun run scripts/seed-rule-blqiuge.ts
//
// ================= 站点侦察结论(2026-11-07 实测) =================
// - GBK 编码, fetcher 自动检测解码
// - 直连无防护(curl 任意 UA 200), engine: http 即可
// - 列表页无分页(单页全量 ~90 本), 各分类页如 /xuanhuanxiaoshuo/
// - 书籍页 og:novel:* meta 全套 + .listmain dd>a 目录(全量单页, ~876 章)
// - 正文 #content.showtxt, GBK, <br> 分段, 有隐藏内容提示和广告尾部
// - 下一章 = a:contains(下一章)@href, 无章内分页
//
// ================= 数据清洗范围 =================
// clean.adPatterns 适用于【所有采集获取到的数据】, 不止章节正文:
//   - 列表页字段: 书名/作者/分类/最新章节/简介
//   - 书籍页字段: 书名/作者/分类/简介/最新章节/完结状态
//   - 目录字段: 章节标题/分卷名
//   - 正文字段: 章节内容(HTML 清洗 + 广告正则)
//   - 收尾字段: latestChapter(最新章节, 走 cleanChapterTitle + adPatterns)
// runner.ts 透传 rule.clean.adPatterns 至 cleanTextField/cleanIntro/cleanChapterTitle
// 全部文本出口, 与 cleanContentHtml(正文)同口径, 站点尾巴/广告词在各字段统一剥除。
// ============================================================
export {}

export const RULE_NAME = '笔趣阁(www.blqiuge.cc)·GBK直连SSR采集'

export const ruleConfig = {
  list: {
    enabled: true,
    // 分类页(玄幻小说), 无分页 — 单页全量
    urlTemplate: 'https://www.blqiuge.cc/xuanhuanxiaoshuo/',
    itemSelector: { type: 'css', expression: '.novelslist2 li:has(.s2)' },
    fields: {
      title: { type: 'css', expression: '.s2 a', attr: 'text' },
      url: { type: 'css', expression: '.s2 a', attr: 'href' },
      author: { type: 'css', expression: '.s4', attr: 'text' },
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
      category: { type: 'css', expression: "meta[property='og:novel:category']", attr: 'content' },
      cover: { type: 'css', expression: "meta[property='og:image']", attr: 'content' },
      intro: { type: 'css', expression: "meta[property='og:description']", attr: 'content' },
      latestChapter: { type: 'css', expression: "meta[property='og:novel:latest_chapter_name']", attr: 'content' },
      status: { type: 'css', expression: "meta[property='og:novel:status']", attr: 'content' },
    },
  },
  toc: {
    enabled: true,
    // 目录内嵌书籍页, .listmain dd>a 全量单页(实测 876 章)
    itemSelector: { type: 'css', expression: '.listmain dd a' },
    fields: {
      title: { type: 'css', expression: 'a', attr: 'text' },
      url: { type: 'css', expression: 'a', attr: 'href' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    fields: {
      // #content.showtxt 内有 <script> 标签和 <br> 分段, cleaner 会剥 script
      content: { type: 'css', expression: '#content', attr: 'html' },
    },
    // 无章内分页, 下一章链接是 /book/{id}/ (返回目录页)
    pagination: { enabled: false, maxPages: 1 },
  },
  fetch: {
    engine: 'http',
    uaMode: 'rotate',
    autoCookie: true,
    referer: true,
    refererChain: true,
    timeout: 20000,
    retries: 2,
  },
  clean: {
    removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'],
    adPatterns: [
      '(www\\.)?blqiuge\\.cc',
      '笔趣阁',
      '请记住本书首发域名',
      '笔趣阁手机版阅读网址',
      '手机版阅读网址',
      '：。手机',
      'm\\.blqiuge\\.cc',
      '后面还有\\d+个字内容被隐藏了',
      '本章未完.*?点击下一页继续阅读',
    ],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'],
    normalize: true,
  },
}

const BASE = 'http://localhost:3000'

async function main() {
  // 幂等: 同名规则先删后建
  const listRes = await fetch(`${BASE}/api/admin/rules?take=200`)
  const listJson = (await listRes.json()) as { ok: boolean; data?: unknown }
  const rules = (Array.isArray(listJson.data) ? listJson.data : []) as { id: string; name: string }[]
  const existing = rules.find((r) => r.name === RULE_NAME)
  if (existing) {
    const del = await fetch(`${BASE}/api/admin/rules/${existing.id}`, { method: 'DELETE' })
    console.log('旧规则已删除:', existing.id)
  }
  const res = await fetch(`${BASE}/api/admin/rules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: RULE_NAME,
      description:
        'blqiuge.cc GBK 编码直连 SSR 笔趣阁系站点。列表=分类页 /xuanhuanxiaoshuo/ .novelslist2 li(.s1 分类/.s2 a 书名+href/.s3 a 最新章/.s4 作者) 无分页全量 ~90 本 / ' +
        '书籍页 og:novel:* meta 全套(book_name/author/category/image/description/status/latest_chapter_name) / ' +
        '目录 .listmain dd>a 全量单页(实测 876 章) / ' +
        '正文 #content.showtxt <br> 分段, 有隐藏内容提示和广告尾部, cleaner 剥 script+广告正则。' +
        '【数据清洗范围=所有采集数据】clean.adPatterns 透传至全部文本出口(书名/作者/分类/简介/章节标题/分卷名/最新章节), 与正文同口径剥站点尾巴与广告词。',
      enabled: true,
      config: ruleConfig,
    }),
  })
  const json = (await res.json()) as { ok: boolean; data?: { id?: string }; message?: string }
  console.log('入库结果:', json.ok ? `OK id=${json.data?.id}` : json.message)
  if (!json.ok) process.exit(1)
}

if (import.meta.main) main().catch((e) => { console.error(e); process.exit(1) })
