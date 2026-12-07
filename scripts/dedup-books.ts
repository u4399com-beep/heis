#!/usr/bin/env bun
// 全库 SEO 变体去重清理: 同作者+简介前150字(去空白)相同的书视为同一本,
// 保留书名最长(真实书名)的, 删除其他变体(书+章节+txt文件)。
// 运行: bun run scripts/dedup-books.ts
import { db } from '../src/lib/db'
import { deleteBookTxt } from '../src/lib/crawl/storage'

async function main() {
  const books = await db.book.findMany({
    select: { id: true, name: true, author: true, intro: true, sourceUrl: true, storageMode: true, _count: { select: { chapters: true } } },
  })
  console.log(`全库书籍: ${books.length} 本`)

  // 按 author + introFp 分组
  const groups = new Map<string, typeof books>()
  for (const b of books) {
    const fp = (b.intro || '').replace(/\s/g, '').slice(0, 150)
    if (fp.length < 20) continue  // 简介太短不参与去重
    const key = b.author + '|' + fp
    const arr = groups.get(key) || []
    arr.push(b)
    groups.set(key, arr)
  }

  let deleted = 0
  for (const [key, group] of groups) {
    if (group.length < 2) continue
    // 保留真实书名: 优先 cleanSeoBookName 后不变的(无SEO后缀), 其次章节数多,
    // 最后书名最短(去除人物名后缀变体, 如"大佬...四宝" 优于 "大佬...四宝薄宴沉唐暖宁")
    const seoScore = (name: string) => {
      // 简单判断: 书名含常见 SEO 后缀词的降权
      const tails = ['全文阅读','最新章节','笔趣阁','txt','无弹窗','完整版','完结版','免费阅读']
      return tails.some(t => name.includes(t)) ? 1 : 0
    }
    group.sort((a, b) =>
      seoScore(a.name) - seoScore(b.name)  // 无SEO后缀优先
      || b._count.chapters - a._count.chapters  // 章节多优先
      || a.name.length - b.name.length  // 书名短优先(去人物名后缀变体)
    )
    const keep = group[0]
    const dups = group.slice(1)
    console.log(`\n去重组(作者=${keep.author}, 简介fp=${(keep.intro||'').slice(0,20)}...):`)
    console.log(`  保留: 《${keep.name}》(${keep._count.chapters}章)`)
    for (const d of dups) {
      console.log(`  删除: 《${d.name}》(${d._count.chapters}章) ${d.sourceUrl.slice(-25)}`)
      await db.chapter.deleteMany({ where: { bookId: d.id } })
      if (d.storageMode === 'txt') await deleteBookTxt(d.id).catch(() => {})
      await db.book.delete({ where: { id: d.id } }).catch(() => {})
      deleted++
    }
  }
  console.log(`\n清理完成: 删除 ${deleted} 本变体`)
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
