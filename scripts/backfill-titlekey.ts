#!/usr/bin/env bun
// 回填现有书籍的 titleKey(去噪归一书名+作者键) —— schema 新增字段后历史数据为空,
// 本脚本批量计算并更新, 使同书变体去重在历史数据上也生效
// 运行: bun run scripts/backfill-titlekey.ts
import { db } from '../src/lib/db'
import { t2sText } from '../src/lib/crawl/cleaner'

// 内联 cleanSeoBookName(与 runner.ts 同实现, 避免从大模块导入)
const SEO_TAIL_WORDS = [
  '全文阅读', '最新章节', '笔趣阁', 'txt下载', '无弹窗广告', '无弹窗', '完整版全文',
  '完整版', '完结版', '免费阅读', '在线阅读', '无广告', '无删减版', '精校版', '校对版',
  '全本完结', '最新更新', '全文免费', '无弹窗阅读', '无弹窗全文', '手机阅读', '在线观看',
  'txt全集下载', 'epub下载', 'pdf下载', '无错版', '精校完整版', '八一中文网', '顶点小说',
  '快眼看书', '随风小说', '八零电子书', '书海阁', '全本小说', '完结小说', '全文txt',
  'txt全文', '全文在线', '在线全文', '免费全文', '免费全本', '全本免费', '完整全文',
  '最新章节列表', '章节目录', '全文目录', '最新章節', '全文閱讀',
]
const SEO_TAIL_SUFFIX_RE = /[\s\-_·•|/\\：:，,。.、】\]）)"']+$/
function cleanSeoBookName(name: string): string {
  if (!name || name.length < 4) return name
  let cleaned = name.trim()
  let prev = ''
  for (let i = 0; i < 4 && prev !== cleaned && cleaned.length > 0; i++) {
    prev = cleaned
    const lower = cleaned.toLowerCase()
    for (const tail of SEO_TAIL_WORDS) {
      if (lower.endsWith(tail.toLowerCase())) {
        cleaned = cleaned.slice(0, cleaned.length - tail.length).replace(SEO_TAIL_SUFFIX_RE, '')
        break
      }
    }
  }
  return cleaned.length >= 2 ? cleaned : name
}

function normalizeBookTitle(name: string): string {
  if (!name) return ''
  let s = cleanSeoBookName(name).trim()
  s = s.replace(/[《【「『]/g, '').replace(/[》】」』]/g, '')
  s = s.replace(/[（(][^）()（）]*[）)]/g, '')
  s = s.replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
  s = t2sText(s)
  s = s.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
  return s
}
function normalizeAuthor(author: string): string {
  if (!author) return ''
  let s = String(author).trim()
  s = s.replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
  s = t2sText(s)
  s = s.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
  return s
}
function computeTitleKey(name: string, author: string): string {
  const t = normalizeBookTitle(name)
  const a = normalizeAuthor(author)
  if (!t) return ''
  return (t + '|' + a).slice(0, 120)
}

async function main() {
  const books = await db.book.findMany({ select: { id: true, name: true, author: true, titleKey: true } })
  console.log(`总书籍: ${books.length}`)
  let updated = 0
  let emptyKey = 0
  // 同时检测重复 titleKey, 报告变体组
  const keyMap = new Map<string, string[]>()
  for (const b of books) {
    const key = computeTitleKey(b.name, b.author)
    if (!key) { emptyKey++; continue }
    if (b.titleKey !== key) {
      await db.book.update({ where: { id: b.id }, data: { titleKey: key } }).catch(() => {})
      updated++
    }
    const arr = keyMap.get(key) || []
    arr.push(b.name)
    keyMap.set(key, arr)
  }
  console.log(`回填 titleKey: ${updated} 本, 空键(纯符号书名): ${emptyKey} 本`)
  // 报告重复 titleKey(同书变体)
  const dups = [...keyMap.entries()].filter(([, names]) => names.length > 1)
  if (dups.length > 0) {
    console.log(`\n发现 ${dups.length} 组同 titleKey 变体(可手动去重):`)
    for (const [key, names] of dups.slice(0, 20)) {
      console.log(`  [${key.slice(0, 30)}] ${names.join(' | ')}`)
    }
    if (dups.length > 20) console.log(`  ... 共 ${dups.length} 组`)
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
