#!/usr/bin/env bun
// 添加 AAA小说(www.aaawz.cc) 采集规则
// 运行: bun run scripts/add-aaawz-rule.ts
import { db } from '../src/lib/db'

const AAAWZ_RULE = {
  list: {
    enabled: true,
    urlTemplate: 'https://www.aaawz.cc/',
    itemSelector: { type: 'css', expression: '.book-item' },
    fields: {
      title: { type: 'css', expression: 'h3', attr: 'text' },
      // 封面图 src /bookimg/17/54/2854.jpg → 提取 tid 构造书籍页 hash URL
      bookUrl: {
        type: 'css', expression: '.book-cover img', attr: 'src',
        replaceFrom: '.*\\/bookimg\\/\\d+\\/\\d+\\/(\\d+)\\.jpg.*',
        replaceTo: 'https://www.aaawz.cc/#/book/$1/17',
      },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  book: {
    enabled: true,
    fields: {
      name: { type: 'css', expression: '.book-cover-info img', attr: 'alt' },
      cover: { type: 'css', expression: '.book-cover-info img', attr: 'src' },
      author: { type: 'css', expression: '.author', attr: 'text', replaceFrom: '作者：', replaceTo: '' },
      intro: { type: 'css', expression: '.intro-content', attr: 'text' },
      latestChapter: { type: 'css', expression: '.latest-chapter', attr: 'text', replaceFrom: '最新章节：', replaceTo: '' },
    },
  },
  // 正文加密: api-chapter 的 content 是编码字符串, 浏览器渲染亦为乱码, 无法有效采集正文
  // 目录 api-chapterlist 标题亦被字符替换(将1肖 蚣堤), 暂不采集章节
  toc: { enabled: false },
  content: { enabled: false },
  fetch: { engine: 'browser', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 25000, retries: 2 },
  clean: { removeSelectors: ['script', 'style', 'iframe'], adPatterns: [], whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'], normalize: true },
}

async function main() {
  let site = await db.site.findFirst({ where: { domain: 'www.aaawz.cc' } })
  if (!site) {
    site = await db.site.create({ data: { domain: 'www.aaawz.cc', name: 'AAA小说(3A小说网)', title: 'AAA小说_3A小说网', description: 'Vue SPA + lz-string API + v3.js 字符替换 + 正文加密', keywords: '小说,3A小说网,AAA小说' } })
  }
  console.log('站点:', site.name, site.id)

  const existing = await db.rule.findFirst({ where: { name: 'AAA小说(www.aaawz.cc)·首页列表采集' } })
  if (existing) {
    await db.rule.update({
      where: { id: existing.id },
      data: { config: JSON.stringify(AAAWZ_RULE), description: 'aaawz.cc 首页列表采集。Vue SPA + lz-string + v3.js 字符替换。正文加密(浏览器渲染亦乱码), 仅采集书籍元数据。tid 从封面图 /bookimg/{siteid}/{x}/{tid}.jpg 提取。' },
    })
    console.log('规则已更新:', existing.id)
  } else {
    const r = await db.rule.create({
      data: {
        name: 'AAA小说(www.aaawz.cc)·首页列表采集',
        description: 'aaawz.cc 首页列表采集。Vue SPA + lz-string + v3.js 字符替换。正文加密(浏览器渲染亦乱码), 仅采集书籍元数据。tid 从封面图 /bookimg/{siteid}/{x}/{tid}.jpg 提取。',
        config: JSON.stringify(AAAWZ_RULE),
      },
    })
    console.log('规则已创建:', r.id)
  }
  console.log('完成')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
