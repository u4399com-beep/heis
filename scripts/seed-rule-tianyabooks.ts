// ============================================================
// 种子脚本: 天涯书库 (www.tianyabooks.com) GBK 编码直连 SSR 采集规则
// 用法: bun run scripts/seed-rule-tianyabooks.ts
//
// ================= 站点侦察结论(2026-11-10 page_reader 实测) =================
// - GBK 编码(charset=gbk), fetcher 自动检测解码
// - Cloudflare CDN, 直连可能被 TLS 重置(沙箱实测), 生产服务器直连正常
// - 列表页=分类页(如 /romance/), #neirong div 内 <li><a target="_blank">作者：书名</a></li>
//   无分页(单页全量, 实测言情分类 ~989 本)
// - 书籍页: .catalog h1 → 《书名》, .info → 作者：XXX, .intro p → 简介, .idx-list li a → 章节目录
// - 章节页: .meta + p → 正文(<br> 分段, &nbsp; 缩进), a:contains(下一章) → 下章链接
//
// ================= 数据清洗范围 =================
// clean.adPatterns 适用于【所有采集获取到的数据】(runner 透传至全部文本出口):
//   列表(书名/作者) + 书籍(书名/作者/简介) + 目录(章节标题) + 正文 + 最新章节
// ============================================================
export {}

export const RULE_NAME = '天涯书库(www.tianyabooks.com)·GBK直连SSR采集'

export const ruleConfig = {
  list: {
    enabled: true,
    // 分类页(言情), 无分页 — 单页全量 ~989 本
    // 其他分类: /dushi/ /chuanyue/ /period/ /horror/ /world/ /cn/ /spy/ /sf/ /fantasy/ /xyqc/ /yulequan/ /bl_novels/ /gongdou/ /hist/ /xiuzhen/
    urlTemplate: 'https://www.tianyabooks.com/romance/',
    // #neirong div 内所有 li: 每个含 <a target="_blank" href="/cat/slug/">作者：书名</a>
    itemSelector: { type: 'css', expression: '#neirong li:has(a[target="_blank"])' },
    fields: {
      // 文本格式 "作者：书名" — replaceFrom 剥作者前缀留书名
      title: { type: 'css', expression: 'a', attr: 'text', replaceFrom: '^[^：:]*[：:]\\s*', replaceTo: '' },
      url: { type: 'css', expression: 'a', attr: 'href' },
      // 同一 a 文本, replaceFrom 剥书名留作者
      author: { type: 'css', expression: 'a', attr: 'text', replaceFrom: '[：:].*$', replaceTo: '' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  book: {
    enabled: true,
    fields: {
      // .catalog h1 → "《书名》" (含 Google 注释 span, .text() 拼接), replaceFrom 剥《》
      name: { type: 'css', expression: '.catalog h1', attr: 'text', replaceFrom: '《|》', replaceTo: '' },
      // .info → "作者：静水边(木更木更)", replaceFrom 剥前缀
      author: { type: 'css', expression: '.info', attr: 'text', replaceFrom: '^作者[：:]\\s*', replaceTo: '' },
      // .intro p → 简介正文
      intro: { type: 'css', expression: '.intro p', attr: 'text' },
    },
  },
  toc: {
    enabled: true,
    // .idx-list li a → href="252823.html"(相对路径), text="第1章"
    itemSelector: { type: 'css', expression: '.idx-list li a' },
    fields: {
      title: { type: 'css', expression: 'a', attr: 'text' },
      url: { type: 'css', expression: 'a', attr: 'href' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    fields: {
      // .meta + p: 紧邻 <div class="meta"> 的 <p> 即正文(含 <br> 分段 + &nbsp; 缩进)
      content: { type: 'css', expression: '.meta + p', attr: 'html' },
    },
    // 无章内分页, 下一章链接是 a:contains(下一章)@href(指向下一个 .html, 非同章分页)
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
    removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript', '.google-anno', '.adsbygoogle', '.gsc-control-cse'],
    adPatterns: [
      '(www\\.)?tianyabooks\\.com',
      '天涯书库',
      'google-anno',
      'googlesyndication',
      'adsbygoogle',
      'pagead2\\.googlesyndication',
      '购买畅销书籍',
      '采购纺织面料',
      '本章未完.*?点击下一页继续阅读',
      '请记住.*?域名',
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
        'tianyabooks.com GBK 编码直连 SSR 天涯书库。列表=分类页 /romance/ #neirong li(.neirong div 内 li>a[target=_blank] 文本"作者：书名"冒号分隔, replaceFrom 剥前缀分别取书名/作者) 无分页全量 ~989 本 / ' +
        '书籍页 .catalog h1 → 《书名》(replaceFrom 剥《》) .info → 作者：XXX(replaceFrom 剥前缀) .intro p → 简介 .idx-list li a → 章节目录(相对 .html) / ' +
        '正文 .meta + p(adjacent sibling, <br> 分段 + &nbsp; 缩进) cleaner 剥 Google 广告(google-anno/adsbygoogle/googlesyndication)。' +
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
