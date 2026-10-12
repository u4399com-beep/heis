// ============================================================
// 种子脚本: 墨阅·极速 (moyue.app) 聚合API采集规则
// 用法: bun run scripts/seed-rule-moyue.ts
// 来源: https://www.yckceo.com/yuedu/shuyuan/json/id/7939.json (legado 书源 7939)
//
// ================= 书源分析 =================
// bookSourceName: 📖墨阅·极速
// bookSourceUrl: moyue://rapid
// host: https://moyue.app
// bookSourceGroup: 墨阅
// 类型: 聚合API站 (legado 协议适配层), 全 JSON 响应
// 登录: 需要邮箱+密码登录获取 token (header Authorization: Bearer {token})
//   loginUrl: POST /api/user/login {email, password} → {token}
//   登录后 source.getVariable() 存 {token, host, platform, gender, mode}
// 多平台: 番茄/七猫/得奇等, 默认平台=全部(自动选番茄)
//
// 四层端点(legado 原文反译):
//  1) 搜索: GET /legado/search?key={key}&page={page}&tab=小说&source={platform}
//     响应: JSON 数组, 每项 {name, author, coverUrl, intro, kind, lastChapter, wordCount, bookUrl, origin}
//     bookUrl 为上游平台书籍URL (需 detailUrlOf 转换)
//  2) 详情: GET /legado/detail?url={bookUrl}
//     响应: JSON 对象 {name, author, coverUrl, intro, kind, lastChapter, wordCount, bookUrl, bookType}
//     tocUrl: GET /legado/toc?url={bookUrl}
//  3) 目录: GET /legado/toc?url={bookUrl}
//     响应: JSON 数组, 每项 {title, url, isVolume, bookType}
//     chapterUrl 为上游章节URL (需 contentUrlOf 转换)
//  4) 正文: GET /legado/content?url={chapterUrl}&fmt=legado
//     响应: JSON 对象 {lines: [段落1, 段落2, ...], bookType, error?, playUrl?}
//     正文 = r.lines.join('\n'), 可能经 /legado/render 渲染
//
// 字段映射 (legado $.xxx → heis json 表达式):
//   ruleSearch: bookList=$, name=$.name, author=$.author, bookUrl=<js>detailUrlOf,
//     coverUrl=$.coverUrl, intro=$.intro, kind={{$.origin}} {{$.kind}},
//     lastChapter=$.lastChapter, wordCount=$.wordCount
//   ruleBookInfo: name=$.name, author=$.author, coverUrl=$.coverUrl, intro=$.intro,
//     kind={{$.origin}} {{$.kind}}, lastChapter=$.lastChapter, wordCount=$.wordCount,
//     tocUrl=<js>host+'/legado/toc?url='+encodeURIComponent(b.bookUrl)
//   ruleToc: chapterList=<js>JSON.stringify(r)$[*], chapterName=$.title,
//     chapterUrl=<js>contentUrlOf(J(result).url), isVolume=$.isVolume
//   ruleContent: content=<js>(r.lines||[]).join('\n')
//
// heis 转换策略:
//   - bookUrl: legado detailUrlOf(bu) = host+'/legado/detail?url='+encodeURIComponent(bu)
//     → heis json expression='bookUrl' + replaceFrom/replaceTo 合成 /legado/detail?url=...
//   - tocUrl: 从书籍详情响应取 bookUrl, 合成 /legado/toc?url=...
//     → heis tocLink const 表达式
//   - chapterUrl: legado contentUrlOf(cu) = host+'/legado/content?url='+encodeURIComponent(cu)+'&fmt=legado'
//     → heis json expression='url' + replaceFrom/replaceTo 合成 /legado/content?url=...&fmt=legado
//   - content: r.lines 数组 join('\n')
//     → heis json expression='lines' (引擎对数组字段自动 join, 或用 plainText 模式)
//
// ⚠ 注意: moyue.app 需要登录 token, 未登录时 API 返 401。
//   本规则配置 customUa + headers Authorization, 实际使用需通过环境变量
//   MOYUE_TOKEN 设置 token (或留空测试未登录可达性)。
//   配合 FOREIGN_PROXY_URL 使用国外代理探查。
// ============================================================
export {}

export const RULE_NAME = '墨阅·极速 (moyue.app)·聚合API采集'

export const ruleConfig = {
  list: {
    enabled: true,
    // 搜索固定关键词"剑"(URL编码), tab=小说, source=番茄(默认平台)
    // {page} 由 runner 展开 (page=1 首页)
    urlTemplate:
      'https://moyue.app/legado/search?key=%E5%89%91&page={page}&tab=%E5%B0%8F%E8%AF%B4&source=%E7%95%AA%E8%8C%84',
    // 响应为 JSON 数组, $ = 根数组, 每项即一本书
    itemSelector: { type: 'json', expression: '$' },
    fields: {
      name: { type: 'json', expression: 'name' },
      author: { type: 'json', expression: 'author' },
      cover: { type: 'json', expression: 'coverUrl' },
      intro: { type: 'json', expression: 'intro' },
      category: { type: 'json', expression: 'kind' },
      latestChapter: { type: 'json', expression: 'lastChapter' },
      wordCount: { type: 'json', expression: 'wordCount' },
      // bookUrl 为上游平台书籍URL, 需转换为 moyue detail API URL
      // detailUrlOf(bu) = host + '/legado/detail?url=' + encodeURIComponent(bu)
      // heis: 用 replaceFrom/replaceTo 把 bookUrl 值包装成 /legado/detail?url=...
      // 相对路径模板: parseList 对 urlFields 做 absolutize(按列表页URL补全 host)
      bookUrl: {
        type: 'json',
        expression: 'bookUrl',
        replaceFrom: '^(.+)$',
        replaceTo: '/legado/detail?url=$1',
      },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  book: {
    enabled: true,
    fields: {
      name: { type: 'json', expression: 'name' },
      author: { type: 'json', expression: 'author' },
      cover: { type: 'json', expression: 'coverUrl' },
      intro: { type: 'json', expression: 'intro' },
      category: { type: 'json', expression: 'kind' },
      latestChapter: { type: 'json', expression: 'lastChapter' },
      // wordCount 可能是字符串"123.00万字", 保留原值交 smartCompleteDetect
    },
  },
  toc: {
    enabled: true,
    // tocUrl: 从书籍详情响应取 bookUrl, 合成 /legado/toc?url=...
    // legado: host + '/legado/toc?url=' + encodeURIComponent(b.bookUrl)
    // heis: tocLink const 表达式, {q.bookUrl} 取书籍详情页 URL 查询参数
    // 但 bookUrl 在详情页是 JSON body 字段而非 URL 查询参数
    // → 使用书籍详情页 URL 本身作为 toc 的 source (moyue detail URL 含 ?url=bookUrl)
    // → tocLink 从 detail URL 提取 url 参数, 重新拼 toc URL
    // 简化: 直接用书籍页 URL 作为 toc URL (moyue detail 和 toc 都接 ?url=bookUrl)
    // 但 detail 返回单个对象, toc 返回数组 — 需不同端点
    // → tocLink: /legado/toc?url={q.url} (q.url = detail URL 的 ?url= 参数值)
    tocLink: { type: 'const', expression: '/legado/toc?url={q.url}' },
    // 响应为 JSON 数组, $ = 根数组, 每项即一章
    itemSelector: { type: 'json', expression: '$' },
    fields: {
      title: { type: 'json', expression: 'title' },
      // chapterUrl 为上游章节URL, 需转换为 moyue content API URL
      // contentUrlOf(cu) = host + '/legado/content?url=' + encodeURIComponent(cu) + '&fmt=legado'
      url: {
        type: 'json',
        expression: 'url',
        replaceFrom: '^(.+)$',
        replaceTo: '/legado/content?url=$1&fmt=legado',
      },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    fields: {
      // legado: (r.lines||[]).join('\n')
      // heis: json expression='lines' 取数组, plainText 模式自动 join
      content: { type: 'json', expression: 'lines' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  fetch: {
    engine: 'http',
    // moyue 是 API 站, 用桌面 UA + JSON Accept
    uaMode: 'desktop',
    headers: {
      Accept: 'application/json',
      // 登录 token: 环境变量 MOYUE_TOKEN 设置后注入 Authorization header
      // 未设置时不加 (测试未登录可达性)
      ...(process.env.MOYUE_TOKEN
        ? { Authorization: `Bearer ${process.env.MOYUE_TOKEN}` }
        : {}),
    },
    autoCookie: true,
    referer: true,
    timeout: 20000,
    retries: 2,
    waitMs: 500,
    hostGateLimit: 3,
  },
  clean: {
    removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'],
    adPatterns: [
      '(www\\.)?[a-z0-9-]+\\.(com|net|cc|org|info|top|xyz|vip|site)(\\/\\S*)?',
      '墨阅',
      'moyue\\.app',
    ],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'],
    // API 正文为纯文本数组 (lines), plainText 模式: \n 分段成 <p>
    normalize: true,
    plainText: true,
  },
}

const BASE = 'http://localhost:3000'

async function main() {
  // 幂等: 同名规则先删后建
  const listRes = await fetch(`${BASE}/api/admin/rules?take=100`)
  const listJson = (await listRes.json()) as { ok: boolean; data?: unknown }
  const rules = (Array.isArray(listJson.data) ? listJson.data : []) as { id: string; name: string }[]
  const existing = rules.find((r) => r.name === RULE_NAME)
  if (existing) {
    const del = await fetch(`${BASE}/api/admin/rules/${existing.id}`, { method: 'DELETE' })
    const delJson = (await del.json()) as { ok: boolean }
    console.log('旧规则已删除:', existing.id, delJson.ok)
  }
  const res = await fetch(`${BASE}/api/admin/rules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: RULE_NAME,
      description:
        '墨阅·极速(moyue.app)聚合API四层JSON采集: search(固定"剑"关键词+tab=小说+source=番茄)/' +
        'detail(og style JSON)/toc(根数组)/content(lines数组join). ' +
        'legado 书源 7939 反译, detailUrlOf/contentUrlOf URL转换用 replaceFrom/replaceTo 实现. ' +
        '⚠ 需登录token: 环境变量 MOYUE_TOKEN 设置后自动注入 Authorization: Bearer header. ' +
        '建议配合 FOREIGN_PROXY_URL 使用国外代理探查.',
      enabled: true,
      config: ruleConfig,
    }),
  })
  const json = (await res.json()) as { ok: boolean; data?: { id?: string }; message?: string }
  console.log('入库结果:', json.ok ? `OK id=${json.data?.id}` : json.message)
  if (!json.ok) process.exit(1)
}

if (import.meta.main) main().catch((e) => { console.error(e); process.exit(1) })
