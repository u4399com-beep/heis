// ============================================================
// 默认种子数据 — 开箱即用的演示数据
// 分类 + 默认站点(jiuxiao主题) + blqiuge采集规则 + 演示书籍 + 默认采集任务
// 幂等: 空库时写入, 已有数据时跳过(按 siteCount/ruleCount/bookCount 守卫)
// 用法: bun run scripts/seed.ts
// ============================================================
import { db } from '../src/lib/db'

const CATEGORIES = ['玄幻', '奇幻', '武侠', '仙侠', '都市', '言情', '历史', '军事', '游戏', '科幻', '悬疑', '灵异', '体育', '轻小说', '现实']

const DEMO_BOOKS = [
  { name: '星海尘缘录', author: '墨染千城', cat: '科幻', status: 'completed', intro: '公元3021年，人类文明踏入星海时代。少年陆尘在废弃空间站捡到一枚神秘芯片，从此卷入横跨七大星域的文明博弈。', words: 3200000, cover: 'covers/b-kehuan.webp' },
  { name: '九霄丹帝', author: '青莲剑仙', cat: '仙侠', status: 'ongoing', intro: '一念成丹，一念成帝。被家族除名的废柴少年萧尘偶得上古丹帝传承，从此丹道通神。', words: 5100000, cover: 'covers/b-danyao.webp' },
  { name: '巷尾面馆日常', author: '一碗清汤', cat: '现实', status: 'ongoing', intro: '老城区的巷子深处有一家不起眼的面馆，老板周叙每天只卖一百碗面。来的客人有深夜加班的白领、失恋的学生、退休的老教师……', words: 890000, cover: 'covers/b-chuzheng.webp' },
  { name: '狼牙兵王', author: '独孤流浪', cat: '军事', status: 'ongoing', intro: '没有番号的部队，最强兵器。他们永远不会被曝光，却守护着国家的安宁。', words: 3700000, cover: 'covers/b-junshi.webp' },
  { name: '武道至尊', author: '莫默', cat: '玄幻', status: 'ongoing', intro: '武道通神，一拳破万法。从废材到武道至尊，看少年如何逆天改命。', words: 2800000, cover: 'covers/b-wuxuan.webp' },
  { name: '重回1999', author: '锋临天下', cat: '都市', status: 'completed', intro: '重生回到1999年，带着未来记忆，在这个充满机遇的年代打造商业帝国。', words: 1500000, cover: 'covers/b-dushi.webp' },
]

// blqiuge 首页最近更新采集规则配置
const BLQ_RULE_CONFIG = {
  list: {
    enabled: true,
    urlTemplate: 'https://www.blqiuge.cc/',
    itemSelector: { type: 'css', expression: '.up .l.bd li' },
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

async function main() {
  console.log('== 开始默认种子数据 ==')

  // 1. 分类
  for (let i = 0; i < CATEGORIES.length; i++) {
    await db.category.upsert({
      where: { name: CATEGORIES[i] },
      create: { name: CATEGORIES[i], sortOrder: i },
      update: { sortOrder: i },
    })
  }
  console.log('分类:', CATEGORIES.length)

  // 2. 默认站点 (jiuxiao 主题)
  const siteCount = await db.site.count()
  if (siteCount === 0) {
    await db.site.create({
      data: {
        name: '九霄书城',
        domain: 'localhost:3000',
        themeId: 'jiuxiao',
        title: '九霄中文网 - 热门小说免费在线阅读',
        description: '您的免费在线小说图书馆',
        keywords: '小说,免费阅读,在线小说,玄幻小说,都市小说',
        isDefault: true,
        status: true,
      },
    })
    console.log('默认站点: 九霄书城 (jiuxiao 主题)')
  } else {
    console.log('站点已存在:', siteCount, '个, 跳过')
  }

  // 3. 默认采集规则 (blqiuge 首页最近更新)
  const ruleCount = await db.rule.count()
  let ruleId = ''
  if (ruleCount === 0) {
    const rule = await db.rule.create({
      data: {
        name: '笔趣阁(www.blqiuge.cc)·首页最近更新采集',
        description: 'blqiuge.cc 首页「最近更新」模块采集。GBK 编码直连 SSR。',
        enabled: true,
        config: JSON.stringify(BLQ_RULE_CONFIG),
      },
    })
    ruleId = rule.id
    console.log('默认规则: blqiuge 首页最近更新, ID:', ruleId)
  } else {
    const existing = await db.rule.findFirst({ where: { name: { contains: '首页最近更新' } } })
    ruleId = existing?.id || ''
    console.log('规则已存在:', ruleCount, '条, 跳过')
  }

  // 4. 演示书籍
  const bookCount = await db.book.count()
  if (bookCount === 0) {
    const catMap = new Map<string, string>()
    for (const c of CATEGORIES) {
      const cat = await db.category.upsert({ where: { name: c }, create: { name: c }, update: {} })
      catMap.set(c, cat.id)
    }
    let created = 0
    for (const b of DEMO_BOOKS) {
      await db.book.create({
        data: {
          name: b.name, author: b.author, categoryId: catMap.get(b.cat),
          intro: b.intro, status: b.status, wordCount: b.words, cover: b.cover,
          latestChapter: `第${Math.floor(b.words / 3000)}章 高潮迭起`,
          storageMode: 'db', sourceUrl: `https://demo/${created}`,
        },
      })
      // 创建 3 章演示章节
      const book = await db.book.findFirst({ where: { name: b.name } })
      if (book) {
        for (let i = 1; i <= 3; i++) {
          await db.chapter.create({
            data: {
              bookId: book.id, idx: i, title: `第${i}章 开端${i}`,
              content: `<p>这是${b.name}的第${i}章正文内容。${b.intro.slice(0, 40)}</p><p>故事从这里开始，一段精彩的旅程即将展开。</p><p>主角面临第一个挑战，命运的齿轮开始转动。</p>`,
              wordCount: 3000, fetched: true, storage: 'db',
            },
          }).catch(() => {})
        }
      }
      created++
    }
    console.log('演示书籍:', created, '本 (每本含3章)')
  } else {
    console.log('书籍已存在:', bookCount, '本, 跳过')
  }

  // 5. 默认采集任务
  const taskCount = await db.task.count()
  if (taskCount === 0 && ruleId) {
    await db.task.create({
      data: {
        name: '最近更新采集',
        ruleId,
        mode: 'range',
        listUrl: 'https://www.blqiuge.cc/',
        listStart: 1,
        listEnd: 1,
        recrawlMode: 'incremental',
        storageMode: 'db',
        threadMin: 1,
        threadMax: 3,
        intervalMin: 500,
        intervalMax: 2000,
        smartCategory: true,
        smartComplete: true,
        autoSuggest: false,
        autoRefresh: true,
        refreshIntervalMin: 30,
        status: 'pending',
      },
    })
    console.log('默认任务: 最近更新采集 (pending, 待启动)')
  } else {
    console.log('任务已存在:', taskCount, '个, 跳过')
  }

  console.log('== 种子数据完成 ==')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
