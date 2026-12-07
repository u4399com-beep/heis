#!/usr/bin/env bun
// 添加/更新 AAA小说(www.aaawz.cc) 采集规则 — 字体反爬已攻克版
// 运行: bun run scripts/add-aaawz-rule.ts
// 反爬体系: Vue SPA(hash路由) + lz-string API压缩 + 字体字形交换(字符"蛐"字形画"分")
//   + 动态字符替换(第二层, 依赖 reader_guard_id 会话)
// 攻克方案: list/book/toc 用 HTTP/browser 混合 + json 规则; content 用 browser 渲染
//   (浏览器完成 lz-string 解码 + 第二层动态映射还原, 得到"俄滹厍浇"式字符码),
//   再用 scripts/aaawz-font-map.json 字体映射还原真实字(97% 准确)
import { db } from '../src/lib/db'

const AAAWZ_RULE = {
  list: {
    enabled: true,
    urlTemplate: 'https://www.aaawz.cc/',
    itemSelector: { type: 'css', expression: '.book-item' },
    fields: {
      title: { type: 'css', expression: 'h3', attr: 'text' },
      // 封面图 src /bookimg/17/54/2854.jpg → $1=siteid $2=tid → 构造书籍页 hash URL
      bookUrl: {
        type: 'css', expression: '.book-cover img', attr: 'src',
        replaceFrom: '.*\\/bookimg\\/(\\d+)\\/\\d+\\/(\\d+)\\.jpg.*',
        replaceTo: 'https://www.aaawz.cc/#/book/$2/$1',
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
  toc: {
    enabled: true,
    // tocLink: 从书籍页封面图提取 siteid($1)/tid($2) → 目录 API(标准 JSON, 标题是字体字符码)
    tocLink: {
      type: 'css', expression: '.book-cover-info img', attr: 'src',
      replaceFrom: '.*\\/bookimg\\/(\\d+)\\/\\d+\\/(\\d+)\\.jpg.*',
      replaceTo: 'https://www.aaawz.cc/api-chapterlist-$2-$1?format=g2',
    },
    itemSelector: { type: 'json', expression: 'chapters' },
    fields: {
      cid: { type: 'json', expression: 'cid' },
      title: { type: 'json', expression: 'title' },
      // 章节 URL = 阅读页 hash URL(d.0/d.1 从目录 URL path 提取 tid/siteid)
      url: { type: 'const', expression: 'https://www.aaawz.cc/#/read/{d.0}/{d.1}/{cid}' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  content: {
    enabled: true,
    // browser 渲染阅读页(浏览器完成 lz-string 解码+第二层动态映射), CSS 提取阅读页
    fields: {
      content: { type: 'css', expression: '.reading-page', attr: 'html' },
    },
    pagination: { enabled: false, maxPages: 1 },
  },
  fetch: { engine: 'browser', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 30000, retries: 2 },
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
    site = await db.site.create({ data: { domain: 'www.aaawz.cc', name: 'AAA小说(3A小说网)', title: 'AAA小说_3A小说网', description: 'Vue SPA + lz-string API + 字体字形交换 + 动态字符替换(字体反爬已攻克)', keywords: '小说,3A小说网,AAA小说' } })
  }
  console.log('站点:', site.name, site.id)

  const desc = 'aaawz.cc 采集(字体反爬攻克版)。SPA+lz-string+字体字形交换+动态字符替换。tid/siteid 从封面图 /bookimg/{siteid}/{x}/{tid}.jpg 提取; 目录 api-chapterlist(json); 正文 browser 渲染阅读页(浏览器完成解码+动态映射) + 字体映射表 scripts/aaawz-font-map.json 还原真实字(97%准确)。'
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
