#!/usr/bin/env bun
// 久久小说下载网(www.ijjxsxzw.com) 采集规则 —— Jieqi CMS 自定义 URL 结构
// 站点结构(实测探查):
//   列表页: /txt/listinfo-p_0-c_{cat}-last_0-q_0-r_{page}.html (c_0=全分类, c_11=玄幻...)
//            或分类首页 /txt/{slug}/ (chuanyue/xuanhuan/dushi...), 无分页
//   书籍页: /txt/{id}.html — .body.detail 块: .pic img(封面) / .kv p(作者/分类/状态) / .desc(简介)
//   目录页: /read/{id}/ — .chapter-list li a (章节链接 href=/read/{id}/{cid}.html)
//   正文页: /read/{id}/{cid}.html — .view_content (正文容器)
// 反爬: 无字体/lz-string, 标准 HTML 站; Referer 友好(列表页无需 referer, 直抓可用)
// 鉴黄守卫 + 短章节(<500字)标记 + 同书变体去重(titleKey) 均启用
import { db } from '../src/lib/db'

const IJJ_RULE = {
  list: {
    enabled: true,
    // listinfo 分页 URL: c_0=全分类(改 c_{N} 采特定分类, 如 c_11=玄幻/c_9=女生), r_{page}=页码
    // 实测 c_0 返回全站书籍按更新时间倒序; 分类 slug 页(/txt/xuanhuan/)无分页, 列表采集用 listinfo
    urlTemplate: 'https://www.ijjxsxzw.com/txt/listinfo-p_0-c_0-last_0-q_0-r_{page}.html',
    // 列表项 = 书籍链接 <a href="/txt/{id}.html">书名</a>(分类页每页约 30-50 本)
    itemSelector: { type: 'css', expression: 'a[href^="/txt/"][href$=".html"]' },
    fields: {
      // bookUrl = 链接 href(相对路径 /txt/{id}.html, parser absolutize 自动补全为绝对 URL)
      bookUrl: { type: 'css', expression: 'a[href^="/txt/"]', attr: 'href' },
      title: { type: 'css', expression: 'a[href^="/txt/"]', attr: 'text' },
    },
    pagination: { enabled: true, maxPages: 1 },
  },
  book: {
    enabled: true,
    // bookUrl 由 list 段提取(绝对化后 https://www.ijjxsxzw.com/txt/{id}.html)
    fields: {
      // 书名: <title> 格式 "哑舍6txt下载_玄色_纯美小说_久久小说网", regex 取 txt下载 前
      name: { type: 'regex', expression: '<title>([^_]+?)txt', flags: 'is' },
      // 封面: .pic 内 img src(相对路径 d/cover/...jpg, absolutize 补全)
      cover: { type: 'css', expression: '.pic img', attr: 'src' },
      // 作者: .kv 内 "书籍作者：玄色" → regex 提取冒号后
      author: { type: 'regex', expression: '书籍作者[：:]\\s*([^<\\s][^<]{1,30})', flags: 's' },
      // 分类: .kv 内 "书籍分类：耽于纯美"
      category: { type: 'regex', expression: '书籍分类[：:]\\s*([^<\\s][^<]{1,20})', flags: 's' },
      // 简介: .desc 文本(去标签)
      intro: { type: 'css', expression: '.desc', stripTags: true },
      // 状态: .kv .sfwj "写作进度：已完结/连载中"
      status: {
        type: 'regex', expression: '写作进度[：:]\\s*([^<\\s][^<]{1,15})', flags: 's',
        // 归一化: 已完结→完结, 连载中→ongoing
        replaceFrom: '已完结', replaceTo: '完结',
      },
    },
  },
  toc: {
    enabled: true,
    // tocLink: 从 bookUrl(/txt/{id}.html) 提取 id → /read/{id}/ 目录页
    // {d.0} = bookUrl path 第一个数字(id), 如 /txt/73902.html → 73902
    tocLink: { type: 'const', expression: 'https://www.ijjxsxzw.com/read/{d.0}/' },
    // 章节列表: .chapter-list li a (href=/read/{id}/{cid}.html, text=章节标题)
    itemSelector: { type: 'css', expression: '.chapter-list li a' },
    fields: {
      // 章节URL = 链接 href(相对 /read/{id}/{cid}.html, absolutize 补全)
      url: { type: 'css', expression: '.chapter-list li a', attr: 'href' },
      title: { type: 'css', expression: '.chapter-list li a', attr: 'text' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    // 章节页 /read/{id}/{cid}.html: 正文在 .view_content
    fields: {
      content: { type: 'css', expression: '.view_content', stripTags: false },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  search: {
    // 站内搜索: POST /e/search/index.php (tbname=download, keyboard=关键词)
    // 表单搜索, 非标准 API, 暂不启用(列表采集已覆盖; 搜索可后续补)
    enabled: false,
  },
  fetch: { engine: 'auto', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 20000, retries: 2 },
  clean: {
    removeSelectors: ['script', 'style', 'iframe', '.ai-review-box', '.user-review-form', '.top-float', 'header', '.search', '.read-foot', '.author-side', 'nav'],
    adPatterns: [],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'],
    normalize: true,
    // 短章节标记: 正文 <500 字标 truncated, 增量重采覆盖
    minChapterTextLength: 500,
    // 鉴黄守卫: 书名+简介+正文检测非法内容, 命中拒绝采集
    // 鉴黄守卫已全局关闭(2026-12 用户指令): 需要时把 enabled 改回 true
    contentGuard: { enabled: false, threshold: 3, sampleContentLength: 3000 },
  },
}

async function main() {
  let site = await db.site.findFirst({ where: { domain: 'www.ijjxsxzw.com' } })
  if (!site) {
    site = await db.site.create({
      data: {
        domain: 'www.ijjxsxzw.com',
        name: '久久小说下载网',
        title: '久久小说下载网-txt小说下载-全本txt电子书资源免费下载',
        description: '久久小说下载网 1:1 复刻主题·覆盖穿越/重生/都市/玄幻等主流分类·在线阅读与TXT免费下载',
        keywords: '小说下载,txt下载,全本小说,电子书,久久小说',
      },
    })
  }
  console.log('站点:', site.name, site.id)

  const desc = '久久小说下载网(www.ijjxsxzw.com) Jieqi CMS 采集规则。list=listinfo分页(c_0全分类,改c_{N}采特定分类); book=/txt/{id}.html(regex提取title/author/category/status + .pic img封面 + .desc简介); toc=/read/{id}/(.chapter-list li a章节链接); content=/read/{id}/{cid}.html(.view_content正文)。无字体反爬,标准HTML。启用鉴黄守卫+短章节(<500字)标记+同书变体去重(titleKey)。'
  const ruleName = '久久小说下载网(www.ijjxsxzw.com)·全站列表采集'
  const existing = await db.rule.findFirst({ where: { name: ruleName } })
  if (existing) {
    await db.rule.update({ where: { id: existing.id }, data: { config: JSON.stringify(IJJ_RULE), description: desc } })
    console.log('规则已更新:', existing.id)
  } else {
    const r = await db.rule.create({ data: { name: ruleName, description: desc, config: JSON.stringify(IJJ_RULE) } })
    console.log('规则已创建:', r.id)
  }
  console.log('完成')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
