// ============================================================
// 种子脚本: 笔趣阁 (www.blqiuge.cc) 首页「最近更新」模块采集规则
// 用法: bun run scripts/seed-rule-blqiuge-recent.ts
//
// ================= 站点侦察结论(2026-11-20 page_reader 实测) =================
// - 首页 https://www.blqiuge.cc/ 有 9 大模块(强力推荐/玄幻/修真/都市/穿越/网游/科幻/最近更新/最新入库)
// - 「最近更新」模块在 <div class="up"><div class="l bd"> 内
//   结构: <li><span class="s1">[分类]</span><span class="s2"><a href="/book/{id}/">书名</a></span>
//         <span class="s3"><a href="/book/{id}/">最新章节标题</a></span><span class="s4">作者</span>
//         <span class="s5">MM-DD</span></li>
// - 实测 ~54 条最近更新记录(单页全量, 无分页)
// - 书籍页/目录/正文选择器与现有 blqiuge 规则一致(og:novel:* meta + .listmain dd>a + #content)
// - GBK 编码, fetcher 自动检测解码
// ============================================================
export {}

export const RULE_NAME = '笔趣阁(www.blqiuge.cc)·首页最近更新采集'

export const ruleConfig = {
  list: {
    enabled: true,
    // 首页「最近更新」模块 — 单页全量 ~54 本, 无分页
    urlTemplate: 'https://www.blqiuge.cc/',
    // .up .l.bd 内的 li = 最近更新列表项(区分于其他分类模块的 li)
    itemSelector: { type: 'css', expression: '.up .l.bd li' },
    fields: {
      // .s2 a → 书名 + 书籍页 URL(/book/{id}/)
      title: { type: 'css', expression: '.s2 a', attr: 'text' },
      url: { type: 'css', expression: '.s2 a', attr: 'href' },
      // .s4 → 作者名
      author: { type: 'css', expression: '.s4', attr: 'text' },
      // .s1 → [都市小说] → replaceFrom 剥方括号
      category: { type: 'css', expression: '.s1', attr: 'text', replaceFrom: '\\[|\\]', replaceTo: '' },
      // .s3 a → 最新章节标题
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
      content: { type: 'css', expression: '#content', attr: 'html' },
    },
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
      '手机版阅读网址',
      'm\\.blqiuge\\.cc',
      '后面还有\\d+个字内容被隐藏了',
      '本章未完.*?点击下一页继续阅读',
      '：。手机',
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
    await fetch(`${BASE}/api/admin/rules/${existing.id}`, { method: 'DELETE' })
    console.log('旧规则已删除:', existing.id)
  }
  const res = await fetch(`${BASE}/api/admin/rules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: RULE_NAME,
      description:
        'blqiuge.cc 首页「最近更新」模块采集。列表=首页 .up .l.bd li(.s1 分类/.s2 a 书名+href/.s3 a 最新章节/.s4 作者/.s5 日期) 单页全量 ~54 本 / ' +
        '书籍页 og:novel:* meta 全套 / 目录 .listmain dd>a / 正文 #content.showtxt。' +
        'GBK 编码直连 SSR, 与「笔趣阁·GBK直连SSR采集」规则共用书籍/目录/正文选择器, 仅列表源不同(首页 vs 分类页)。',
      enabled: true,
      config: ruleConfig,
    }),
  })
  const json = (await res.json()) as { ok: boolean; data?: { id?: string }; message?: string }
  console.log('入库结果:', json.ok ? `OK id=${json.data?.id}` : json.message)
  if (!json.ok) process.exit(1)
}

if (import.meta.main) main().catch((e) => { console.error(e); process.exit(1) })
