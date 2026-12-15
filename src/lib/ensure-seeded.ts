// ============================================================
// ensureSeeded — 开箱即用: 空库时自动写入默认站点/分类/规则/任务/演示书籍
// 幂等: 按 site/rule/book/task 计数守卫, 已有数据则跳过
// 被 src/instrumentation.ts (服务启动) 与 scripts/seed.ts (手动) 共用
// 内置采集规则(aaawz 主规则/子库/久久小说)另由 src/lib/builtin-rules.ts
// 版本化固化: 每次启动同步(缺失补建/版本升级), 与空库守卫无关
// ============================================================
import { db } from './db'
import { ensureBuiltinRules } from './builtin-rules'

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

// 单例守卫: 同进程多次调用只跑一次 (HMR / 多次 import 安全)
let seeded = false
let seeding: Promise<void> | null = null

export async function ensureSeeded(): Promise<void> {
  if (seeded) return
  if (seeding) return seeding
  seeding = doSeed()
  await seeding
  seeded = true
}

async function doSeed(): Promise<void> {
  try {
    // 0. 内置采集规则固化(每次启动同步, 与空库无关): 缺失自动补建/版本升级自动推送,
    //    用户 enabled 开关与两次升级间的手工微调按版本保护不覆盖
    const sync = await ensureBuiltinRules()
    if (sync.created.length || sync.updated.length) {
      console.log(
        `[builtin-rules] 固化同步: 新建 ${sync.created.length} 条(${sync.created.join('、')})` +
          (sync.updated.length ? `, 升级/收编 ${sync.updated.length} 条(${sync.updated.join('、')})` : ''),
      )
    }

    // 早退: 已有站点+规则 即视为已初始化 (不重复跑, 避免每次启动扫全表)
    const siteCount = await db.site.count()
    const ruleCount = await db.rule.count()
    if (siteCount > 0 && ruleCount > 0) return

    console.log('[ensureSeeded] 空库检测, 开始写入默认站点/规则/任务/演示数据…')

    // 1. 分类
    for (let i = 0; i < CATEGORIES.length; i++) {
      await db.category.upsert({
        where: { name: CATEGORIES[i] },
        create: { name: CATEGORIES[i], sortOrder: i },
        update: { sortOrder: i },
      })
    }

    // 2. 默认站点 (jiuxiao 主题)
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
      console.log('[ensureSeeded] 默认站点: 九霄书城 (jiuxiao 主题)')
    }

    // 3. 默认采集规则 (blqiuge 首页最近更新): 按名查缺补建(内置规则同步可能已让
    //    ruleCount>0, 不能再用计数守卫, 否则空库只装内置规则时演示任务拿不到规则)
    let ruleId = ''
    const blqExisting = await db.rule.findFirst({ where: { name: '笔趣阁(www.blqiuge.cc)·首页最近更新采集' } })
    if (blqExisting) {
      ruleId = blqExisting.id
    } else {
      const rule = await db.rule.create({
        data: {
          name: '笔趣阁(www.blqiuge.cc)·首页最近更新采集',
          description: 'blqiuge.cc 首页「最近更新」模块采集。GBK 编码直连 SSR。',
          enabled: true,
          config: JSON.stringify(BLQ_RULE_CONFIG),
        },
      })
      ruleId = rule.id
      console.log('[ensureSeeded] 默认规则: blqiuge 首页最近更新')
    }

    // 4. 演示书籍 (前台开箱即有内容可看, 不必等采集)
    const bookCount = await db.book.count()
    if (bookCount === 0) {
      const catMap = new Map<string, string>()
      for (const c of CATEGORIES) {
        const cat = await db.category.upsert({ where: { name: c }, create: { name: c }, update: {} })
        catMap.set(c, cat.id)
      }
      let created = 0
      for (const b of DEMO_BOOKS) {
        const book = await db.book.create({
          data: {
            name: b.name, author: b.author, categoryId: catMap.get(b.cat),
            intro: b.intro, status: b.status, wordCount: b.words, cover: b.cover,
            latestChapter: `第${Math.floor(b.words / 3000)}章 高潮迭起`,
            storageMode: 'db', sourceUrl: `https://demo/${created}`,
          },
        })
        for (let i = 1; i <= 3; i++) {
          await db.chapter.create({
            data: {
              bookId: book.id, idx: i, title: `第${i}章 开端${i}`,
              content: `<p>这是${b.name}的第${i}章正文内容。${b.intro.slice(0, 40)}</p><p>故事从这里开始，一段精彩的旅程即将展开。</p><p>主角面临第一个挑战，命运的齿轮开始转动。</p>`,
              wordCount: 3000, fetched: true, storage: 'db',
            },
          }).catch(() => {})
        }
        created++
      }
      console.log(`[ensureSeeded] 演示书籍: ${created} 本 (每本含 3 章)`)
    }

    // 5. 默认采集任务 (pending, 用户可在后台一键启动)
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
      console.log('[ensureSeeded] 默认任务: 最近更新采集 (pending)')
    }

    console.log('[ensureSeeded] 完成')
  } catch (e) {
    // 种子失败不阻断服务启动 (DB 不可用/迁移未跑等场景)
    console.error('[ensureSeeded] 失败(不阻断启动):', e instanceof Error ? e.message : e)
  }
}
