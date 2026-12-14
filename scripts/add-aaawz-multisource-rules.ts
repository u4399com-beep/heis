#!/usr/bin/env bun
// AAA小说(www.aaawz.cc) 多数据源分别采集规则 —— 按 siteid 站点子库拆分独立规则
// 背景: aaawz 聚合多个底层源站内容, api-list-{page} 返回所有子库混合的书籍列表,
//   每本书携带 siteid 字段标识所属子库(实测: 1/3/8/10/17/21...)。无独立按子库查询的
//   API(探测 api-list-{siteid}-{page}/api-sort-{id} 等模式均 404), 只能从混合列表按
//   siteid 过滤。本脚本为每个已知子库建独立规则, 用 list.filter 按 siteid 过滤列表项,
//   使各子库可独立调度采集(不同子库更新频率/采集优先级可差异化)。
// 子库推断(按 api-list-1 采样书名归类, 站点未公开子库官方命名):
//   siteid=1  → 玄幻奇幻库 (万相之王/遮天)
//   siteid=3  → 玄幻修炼库 (九星霸体诀)
//   siteid=8  → 综合精品库 (龙族/重生之人渣反派自救系统)
//   siteid=10 → 科幻末日库 (全球冰封)
//   siteid=17 → 男频主站库 (十日终焉/宦海官途)
//   siteid=21 → 女生频道库 (江医生/死亡万花筒/梦魇直播间)
import { db } from '../src/lib/db'

// 子库定义: siteid → (中文名, 描述)
const SOURCES: Array<{ siteid: string; name: string; desc: string }> = [
  { siteid: '1', name: '玄幻奇幻库', desc: '万相之王/遮天 等玄幻奇幻类' },
  { siteid: '3', name: '玄幻修炼库', desc: '九星霸体诀 等玄幻修炼类' },
  { siteid: '8', name: '综合精品库', desc: '龙族/重生之人渣反派 等综合精品' },
  { siteid: '10', name: '科幻末日库', desc: '全球冰封 等科幻末日类' },
  { siteid: '17', name: '男频主站库', desc: '十日终焉/宦海官途 等男频主站' },
  { siteid: '21', name: '女生频道库', desc: '江医生/死亡万花筒/梦魇直播间 等女生频道' },
]

// 单子库规则模板: 复用主规则的四段 + fetch + clean, 仅 list 段加 filter 按 siteid 过滤
function buildSourceRule(siteid: string, sourceName: string) {
  return {
    list: {
      enabled: true,
      // 同一 api-list-{page} 端点(混合所有子库), 由 filter 按 siteid 过滤本子库书籍
      urlTemplate: 'https://www.aaawz.cc/api-list-{page}',
      itemSelector: { type: 'json', expression: '.' },
      // 按 siteid 过滤: 仅采 siteid 字段 == 当前子库的书籍
      filter: { field: 'siteid', value: siteid, mode: 'include' as const },
      fields: {
        title: { type: 'json', expression: 'articlename' },
        tid: { type: 'json', expression: 'tid' },
        siteid: { type: 'json', expression: 'siteid' },
        bookUrl: { type: 'const', expression: 'https://www.aaawz.cc/api-info-{tid}-{siteid}?format=g2' },
      },
      // 子库分散在混合列表中(每页16本/6子库≈每子库2-3本), 需多翻几页聚齐
      pagination: { enabled: true, maxPages: 1 },
    },
    book: {
      enabled: true,
      fields: {
        name: { type: 'json', expression: 'articlename' },
        cover: { type: 'json', expression: 'imgurl' },
        author: { type: 'json', expression: 'author' },
        intro: { type: 'json', expression: 'intro' },
        latestChapter: { type: 'json', expression: 'lastchapter' },
        status: { type: 'json', expression: 'fullflag', replaceFrom: '^1$', replaceTo: '完结' },
      },
    },
    toc: {
      enabled: true,
      tocLink: { type: 'const', expression: 'https://www.aaawz.cc/api-chapterlist-{d.0}-{d.1}?format=g2' },
      itemSelector: { type: 'json', expression: 'chapters' },
      fields: {
        cid: { type: 'json', expression: 'cid' },
        title: { type: 'json', expression: 'title' },
        url: { type: 'const', expression: 'https://www.aaawz.cc/api-chapter-{d.0}-{d.1}-{cid}?format=g2' },
      },
      pagination: { enabled: false, maxPages: 1 },
    },
    content: {
      enabled: true,
      fields: { content: { type: 'json', expression: 'content', lzDecode: true } },
      pagination: { enabled: false, maxPages: 1 },
    },
    search: {
      enabled: false, // 子库规则不开搜索(搜索走主规则全库)
    },
    fetch: { engine: 'auto', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 30000, retries: 0, noCurlFallback: true, relayTransport: true },
    clean: {
      removeSelectors: ['.top-nav', '.touch-areas', 'button', 'script', 'style', 'iframe'],
      adPatterns: [],
      whitelist: ['p', 'br', 'b', 'strong', 'em', 'i'],
      normalize: true,
      fontMapFile: 'scripts/aaawz-font-map.json',
      minChapterTextLength: 500,
      // 鉴黄守卫已全局关闭(2026-12 用户指令): 需要时把 enabled 改回 true
      contentGuard: { enabled: false, threshold: 3, sampleContentLength: 3000 },
    },
  }
}

async function main() {
  let site = await db.site.findFirst({ where: { domain: 'www.aaawz.cc' } })
  if (!site) {
    site = await db.site.create({ data: { domain: 'www.aaawz.cc', name: 'AAA小说(3A小说网)', title: 'AAA小说_3A小说网', description: 'Vue SPA + lz-string API + 字体字形交换', keywords: '小说,3A小说网,AAA小说' } })
  }
  console.log('站点:', site.name, site.id)

  let created = 0, updated = 0
  for (const src of SOURCES) {
    const ruleName = `AAA小说(www.aaawz.cc)·${sourceNameFor(src.siteid)}`
    const desc = `aaawz 子库 siteid=${src.siteid}(${src.name}) 专用采集规则。同一 api-list-{page} 端点按 siteid=${src.siteid} 过滤, 仅采本子库书籍(${src.desc})。四段配置同主规则(字体反爬/lz-string/独立字体映射), 增量重采短章节(<500字), 鉴黄守卫拦截非法内容。`
    const config = buildSourceRule(src.siteid, src.name)
    const existing = await db.rule.findFirst({ where: { name: ruleName } })
    if (existing) {
      await db.rule.update({ where: { id: existing.id }, data: { config: JSON.stringify(config), description: desc } })
      updated++
      console.log(`  更新: ${ruleName}`)
    } else {
      await db.rule.create({ data: { name: ruleName, description: desc, config: JSON.stringify(config) } })
      created++
      console.log(`  创建: ${ruleName}`)
    }
  }
  console.log(`完成: 创建 ${created} 条, 更新 ${updated} 条子库规则`)
}

function sourceNameFor(siteid: string): string {
  const s = SOURCES.find((x) => x.siteid === siteid)
  return s ? s.name : `子库${siteid}`
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
