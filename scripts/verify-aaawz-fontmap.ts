#!/usr/bin/env bun
// aaawz.cc 字体映射端到端验证(不跑采集任务, 直接走 API 链路)
// ------------------------------------------------------------
// 验证目标:
//   1. 动态映射链路: api-chapterlist 响应 font.url → ensureFontMap(下载+python生成+缓存)
//   2. 标题还原准确率: "第N章"模式命中率(还原后应接近 100%)
//   3. 正文还原质量: 常用字占比 + 样本对比
// 用法: bun scripts/verify-aaawz-fontmap.ts [tid]
import { db } from '../src/lib/db'
import { ensureFontMap } from '../src/lib/crawl/fontmap'
import LZString from 'lz-string'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const BASE = 'https://www.aaawz.cc'
const HEADERS = { 'User-Agent': UA, Referer: BASE + '/' }

function applyMap(text: string, map: Map<number, number>): string {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    const real = map.get(cp)
    out += real !== undefined ? String.fromCodePoint(real) : ch
  }
  return out
}

// browser 兜底 fetch: 站点/CDN 按 TLS 指纹拒绝脚本流量时, 经 playwright 页面
// 同源 fetch(浏览器 TLS 栈)取回文本 —— 与 fontmap.ts downloadFontViaBrowser 同策略
async function browserFetchText(url: string): Promise<string> {
  const { chromium } = await import('playwright')
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  try {
    const p = await b.newPage()
    await p.goto(new URL(url).origin + '/', { waitUntil: 'commit', timeout: 45000 })
    return await p.evaluate(async (u) => await (await fetch(u)).text(), url)
  } finally {
    await b.close().catch(() => {})
  }
}

async function apiJson(url: string): Promise<Record<string, unknown> | unknown[]> {
  // 裸 fetch 3 次重试(偶发 ECONNRESET) → browser TLS 栈兜底
  let raw = ''
  let lastErr: unknown = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS })
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
      raw = (await res.text()).trim()
      lastErr = null
      break
    } catch (e) {
      lastErr = e
      if (attempt < 3) await new Promise((r) => setTimeout(r, 800 * attempt + Math.random() * 500))
    }
  }
  if (!raw) {
    console.log('  [apiJson] 裸 fetch 失败, browser 兜底:', lastErr instanceof Error ? lastErr.message.slice(0, 80) : String(lastErr).slice(0, 80))
    raw = (await browserFetchText(url)).trim()
  }
  const decoded = LZString.decompressFromBase64(raw) || raw
  try {
    const j = JSON.parse(decoded)
    // 双重压缩兜底(实测个别 api 双层 compressToBase64)
    if (typeof j === 'string') return JSON.parse(LZString.decompressFromBase64(j) || j)
    return j
  } catch {
    throw new Error(`JSON 解码失败: ${url} head=${raw.slice(0, 60)}`)
  }
}

async function main() {
  const tid = process.argv[2]
  // 1. 拿一本书: 参数优先, 否则 api-list-1 首本
  let bookTid: string
  let bookSiteid = '17' // 默认值仅作兜底 —— siteid 每本书不同(17/8/21/1/10/3...), 写死任意值
  // 会让其它子库的书返回 {"error":"获取数据失败"}
  if (tid) {
    bookTid = tid
  } else {
    const list = (await apiJson(`${BASE}/api-list-1`)) as Array<Record<string, unknown>>
    if (!Array.isArray(list) || !list.length) throw new Error('api-list 空列表')
    bookTid = String(list[0].tid)
    bookSiteid = String(list[0].siteid ?? '17')
    console.log(`[list] api-list-1: ${list.length} 本, 取 tid=${bookTid} siteid=${bookSiteid}`)
  }

  // 1.5 参数模式未给 siteid: 从列表反查(遍历前 5 页, 找不到再落默认值)
  if (tid) {
    outer: for (let p = 1; p <= 5; p++) {
      try {
        const list = (await apiJson(`${BASE}/api-list-${p}`)) as Array<Record<string, unknown>>
        if (!Array.isArray(list)) continue
        const hit = list.find((it) => String(it.tid) === tid)
        if (hit) { bookSiteid = String(hit.siteid ?? '17'); console.log(`[list] tid=${tid} 反查 siteid=${bookSiteid}`); break outer }
      } catch { /* 翻页失败容忍, 继续下一页 */ }
    }
  }

  // 2. api-info 书信息
  const info = (await apiJson(`${BASE}/api-info-${bookTid}-${bookSiteid}?format=g2`)) as Record<string, unknown>
  console.log(`[info] 书名(字符码): ${String(info.articlename).slice(0, 20)} | 章节: ${info.lastchapter}`)

  // 3. api-chapterlist 目录(携带 font.url)
  const toc = (await apiJson(`${BASE}/api-chapterlist-${bookTid}-${bookSiteid}?format=g2`)) as {
    font?: { url?: string }
    chapters?: Array<{ cid: number; title: string }>
  }
  if (!toc.chapters?.length) throw new Error('目录为空')
  console.log(`[toc] ${toc.chapters.length} 章, font.url: ${toc.font?.url ?? '(无)'}`)

  // 4. 动态映射表(ensureFontMap: 下载 woff2 → python v2 生成 → 缓存)
  if (!toc.font?.url) throw new Error('响应未携带 font.url, 无法动态验证')
  const fontUrl = new URL(toc.font.url, BASE).toString()
  const t0 = Date.now()
  const map = await ensureFontMap(fontUrl, (m) => console.log(`  [fontmap] ${m}`))
  console.log(`[fontmap] 就绪: ${map.size} 条 (${Date.now() - t0}ms)`)

  // 5. 标题还原验证: "第N章"模式命中率
  const fixed = toc.chapters.map((c) => applyMap(c.title, map).replace(/^([\u4E00-\u9FFF])\s*(\d+)\s*([\u4E00-\u9FFF])\s*/, '第$2章 '))
  const matched = fixed.filter((t) => /^第\s*\d+\s*章/.test(t.trim())).length
  const noNum = fixed.filter((t) => !/^\d+$/.test(t.replace(/^第\s*|\s*章$/g, '').trim()) && !/^第\s*\d+\s*章/.test(t.trim()))
  console.log(`\n== 标题还原验证(前12) ==`)
  fixed.slice(0, 12).forEach((t, i) => console.log(`  ${i + 1}. ${t}`))
  console.log(`"第N章"模式命中: ${matched}/${fixed.length} (${((matched / fixed.length) * 100).toFixed(1)}%)`)
  if (noNum.length) console.log(`非"第N章"标题样本: ${noNum.slice(0, 5).join(' | ')}`)

  // 6. 正文还原验证: 取第 1 章
  const cid = toc.chapters[0].cid
  const chap = (await apiJson(`${BASE}/api-chapter-${bookTid}-${bookSiteid}-${cid}?format=g2`)) as {
    content?: string
    font?: { url?: string }
  }
  if (!chap.content) throw new Error('chapter 响应无 content')
  console.log(`chapter 响应 font.url: ${chap.font?.url ?? '(无)'} ${chap.font?.url && chap.font.url === toc.font?.url ? '(=toc 同字体)' : '(≠toc 独立字体!)'}`)
  // 关键: toc 与 content 是两个独立 API, 各自响应携带各自 font.url(字形分配独立,
  // 实测不同) —— 正文必须用 api-chapter 自己的字体映射, 生产链路 runner contentFontMap
  // 即按响应字体独立 ensureFontMap
  let contentMap = map
  if (chap.font?.url) {
    const chapFontUrl = new URL(chap.font.url, BASE).toString()
    if (chapFontUrl !== fontUrl) {
      contentMap = await ensureFontMap(chapFontUrl, (m) => console.log(`  [fontmap-content] ${m}`))
    }
  }
  const contentRaw = chap.content.startsWith('{') || chap.content.startsWith('[') ? chap.content : LZString.decompressFromBase64(chap.content) || chap.content
  const contentMapped = applyMap(contentRaw, contentMap)
  // 常用字占比(还原后文本应为常用汉字, 错配会产出生僻字)
  const sample = contentMapped.replace(/<[^>]+>/g, '')
  const cjk = [...sample].filter((c) => /[\u4E00-\u9FFF]/.test(c))
  const common = '的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间斯知世什么两次使身者被高已亲其进此话常与活正感'
  const commonSet = new Set([...common])
  const commonRatio = cjk.filter((c) => commonSet.has(c)).length / Math.max(cjk.length, 1)
  console.log(`\n== 正文还原验证(cid=${cid}) ==`)
  console.log(`内容长度: ${sample.length} 字符, CJK ${cjk.length}`)
  console.log(`常用字占比: ${(commonRatio * 100).toFixed(1)}% (经验阈值: 正常>55%, 错配<35%)`)
  console.log(`正文样本: ${sample.slice(0, 120)}`)

  // 7. 持久化验证结果到报告文件
  const report = {
    tid: bookTid, fontUrl, mapSize: map.size,
    titleMatch: { matched, total: fixed.length, ratio: +(matched / fixed.length).toFixed(4) },
    content: { len: sample.length, commonRatio: +commonRatio.toFixed(4), sample: sample.slice(0, 200) },
    titles: fixed.slice(0, 20),
    at: new Date().toISOString(),
  }
  const outPath = 'scripts/font-maps/verify-report.json'
  await import('fs').then((fs) => fs.promises.writeFile(outPath, JSON.stringify(report, null, 1)))
  console.log(`\n报告: ${outPath}`)

  await db.$disconnect()
  process.exit(0)
}

main().catch((e) => { console.error('验证失败:', e); process.exit(1) })
