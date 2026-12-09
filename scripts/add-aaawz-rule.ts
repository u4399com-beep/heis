#!/usr/bin/env bun
// 添加/更新 AAA小说(www.aaawz.cc) 采集规则 — HTTP+lz-string 版(不依赖浏览器渲染列表)
// 反爬体系: Vue SPA(hash路由) + lz-string API压缩 + 字体字形交换 + 动态字符替换
// 攻克: list/book/toc 用 HTTP + api-list/api-info/api-chapterlist(parseJsonBody 自动 lz-string 解码);
//   content 用 browser 渲染阅读页(浏览器完成解码+动态映射) + 字体映射表还原真实字
import { db } from '../src/lib/db'

const AAAWZ_RULE = {
  list: {
    enabled: true,
    // api-list-{page}: lz-string compressToBase64 编码的 JSON 数组(parseJsonBody 自动解码)
    // 解码后字段: tid(书ID), siteid, articlename(书名,字体字符码), author, intro, imgurl(封面), chapters(章节数)
    urlTemplate: 'https://www.aaawz.cc/api-list-{page}',
    itemSelector: { type: 'json', expression: '.' },  // 根数组
    fields: {
      title: { type: 'json', expression: 'articlename' },
      tid: { type: 'json', expression: 'tid' },
      // bookUrl = api-info URL(HTTP JSON, lz-string 自动解码); book 段访问此 URL 提取元数据
      // (hash URL #/book/{tid}/17 HTTP 抓不到 SPA 内容, 改用 api-info API)
      bookUrl: { type: 'const', expression: 'https://www.aaawz.cc/api-info-{tid}-17?format=g2' },
    },
    pagination: { enabled: true, maxPages: 1 },
  },
  book: {
    enabled: true,
    // bookUrl 是 hash URL(#/book/{tid}/17), HTTP 抓不到 SPA 内容
    // 改用 api-info-{tid}-{siteid}?format=g2: lz-string 编码的 JSON(自动解码)
    // 但 book 段的 URL 是 bookUrl(hash), 需要 tocLink 改写为 api-info
    // 简化: book 段直接用 api-info(通过 tocLink 规则的 URL 重写)
    // 这里 book.fields 用 json 从 api-info 提取(bookUrl 被 tocLink 重写为 api-info URL)
    fields: {
      name: { type: 'json', expression: 'articlename' },
      cover: { type: 'json', expression: 'imgurl' },
      author: { type: 'json', expression: 'author' },
      intro: { type: 'json', expression: 'intro' },
      latestChapter: { type: 'json', expression: 'lastchapter' },
    },
  },
  toc: {
    enabled: true,
    // tocLink: 从 bookUrl(api-info-{tid}-{siteid}) 提取 tid/siteid → api-chapterlist
    // d.0 = bookUrl path 第一个数字(tid), d.1 = siteid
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
  fetch: { engine: 'http', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 30000, retries: 2 },
  clean: {
    removeSelectors: ['.top-nav', '.touch-areas', 'button', 'script', 'style', 'iframe'],
    adPatterns: [],
    whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'],
    normalize: true,
    // 字体反爬还原: 字符"蛐"(字形"分") → 真实字"分"
    fontMapFile: 'scripts/aaawz-font-map.json',
  },
}

async function main() {
  let site = await db.site.findFirst({ where: { domain: 'www.aaawz.cc' } })
  if (!site) {
    site = await db.site.create({ data: { domain: 'www.aaawz.cc', name: 'AAA小说(3A小说网)', title: 'AAA小说_3A小说网', description: 'Vue SPA + lz-string API + 字体字形交换(字体反爬已攻克)', keywords: '小说,3A小说网,AAA小说' } })
  }
  console.log('站点:', site.name, site.id)

  const desc = 'aaawz.cc 采集(字体反爬攻克版,HTTP+lz-string)。list=api-list(lz-string自动解码,parseJsonBody兜底); book=api-info(lz-string); toc=api-chapterlist(标准JSON); content=browser渲染阅读页+字体映射表还原。tid从api-list字段提取(不依赖封面图加载)。'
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
