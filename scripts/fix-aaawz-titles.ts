#!/usr/bin/env bun
// 修复 aaawz 存量章节标题 —— 旧静态映射表跨会话失效(字体随会话轮换), 旧表把
// "衤"(字形=第) 错映射成"鹪" 等, 已入库标题全是错字。本脚本重取 api-chapterlist,
// 用动态映射表(ensureFontMap 按当前会话字体生成)重映射标题并回写 DB。
// 注意: 正文内容同样被旧表污染, 无法就地还原(原始字符码未保存), 需整本重采
// (recrawlMode=full) —— 标题先行修复让前台目录立即可读。
import { db } from '../src/lib/db'
import { ensureFontMap } from '../src/lib/crawl/fontmap'
import LZString from 'lz-string'

const RULE_NAME = 'AAA小说(www.aaawz.cc)·首页列表采集'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

/** 标题模式后处理(与 runner.ts collectBookMeta 一致): "衤1涡 xxx" → "第1章 xxx" */
function fixChapterPattern(title: string): string {
  return title.replace(/^([\u4E00-\u9FFF])\s*(\d+)\s*([\u4E00-\u9FFF])\s*/, '第$2章 ')
}

function applyMap(text: string, map: Map<number, number>): string {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    const real = map.get(cp)
    out += real !== undefined ? String.fromCodePoint(real) : ch
  }
  return out
}

async function main() {
  const rule = await db.rule.findFirst({ where: { name: RULE_NAME } })
  if (!rule) throw new Error(`规则不存在: ${RULE_NAME}`)
  const ruleCfg = JSON.parse(rule.config) as { clean?: { fontMapFile?: string } }
  if (!ruleCfg.clean?.fontMapFile) throw new Error('规则未配置 fontMapFile')

  // 受影响书籍: 章节来自 aaawz 规则
  const chapters = await db.chapter.findMany({
    where: { sourceRuleId: rule.id },
    select: { id: true, bookId: true, url: true, title: true },
    take: 100000,
  })
  const bookIds = [...new Set(chapters.map((c) => c.bookId))]
  console.log(`受影响书籍: ${bookIds.length} 本, 章节 ${chapters.length} 条`)

  for (const bookId of bookIds) {
    const book = await db.book.findUnique({ where: { id: bookId } })
    if (!book) continue
    const bookChapters = chapters.filter((c) => c.bookId === bookId)
    // 从章节 URL(#/read/{tid}/{siteid}/{cid}) 提取 tid/siteid
    const m = bookChapters.find((c) => c.url)?.url?.match(/#\/read\/(\d+)\/(\d+)\//)
    if (!m) {
      console.log(`《${book.name}》章节 URL 无 tid/siteid, 跳过`)
      continue
    }
    const [, tid, siteid] = m
    const tocUrl = `https://www.aaawz.cc/api-chapterlist-${tid}-${siteid}?format=g2`
    console.log(`\n《${book.name}》(${bookChapters.length}章) ← ${tocUrl}`)

    const res = await fetch(tocUrl, { headers: { 'User-Agent': UA, Referer: 'https://www.aaawz.cc/' } })
    if (!res.ok) {
      console.log(`  目录抓取失败: HTTP ${res.status}, 跳过`)
      continue
    }
    const raw = (await res.text()).trim()
    const decoded = LZString.decompressFromBase64(raw)
    let data: { font?: { url?: string }; chapters?: { cid: number; title: string }[] }
    try {
      data = JSON.parse(decoded || raw)
    } catch (e) {
      console.log(`  目录解码失败: ${e}`)
      continue
    }
    if (!data?.chapters?.length) {
      console.log('  目录为空, 跳过')
      continue
    }
    if (!data.font?.url) {
      console.log('  响应未携带 font.url, 跳过(字体映射无法确定)')
      continue
    }
    const fontUrl = new URL(data.font.url, 'https://www.aaawz.cc/').toString()
    const fontMap = await ensureFontMap(fontUrl, (msg) => console.log(`  [fontmap] ${msg}`))
    console.log(`  映射表就绪: ${fontMap.size} 条, 源站目录 ${data.chapters.length} 章`)

    // cid → 原始标题
    const rawTitleByCid = new Map<number, string>()
    for (const ch of data.chapters) rawTitleByCid.set(ch.cid, ch.title)

    let updated = 0
    for (const c of bookChapters) {
      const cm = c.url?.match(/#\/read\/\d+\/\d+\/(\d+)/)
      if (!cm) continue
      const rawTitle = rawTitleByCid.get(Number(cm[1]))
      if (rawTitle === undefined) continue
      const newTitle = fixChapterPattern(applyMap(rawTitle, fontMap))
      if (newTitle && newTitle !== c.title) {
        await db.chapter.update({ where: { id: c.id }, data: { title: newTitle } })
        updated++
      }
    }
    console.log(`  标题更新: ${updated}/${bookChapters.length}`)
  }
  console.log('\n完成')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
