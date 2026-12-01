// 一次性数据清洗: 对库内所有已采集章节正文重新跑 cleanContentHtml
// 修复历史入库章节尾部残留的 "https:///book/xxx.html" / "：。：m." 等广告残片
// 幂等: 清洗后内容相同则跳过, 不写 DB
import { db } from '../src/lib/db'
import { cleanContentHtml } from '../src/lib/crawl/cleaner'

async function main() {
  const books = await db.book.findMany({ select: { id: true, name: true } })
  let totalChapters = 0
  let cleanedChapters = 0
  let unchangedChapters = 0
  let skippedNull = 0
  const sampleChanges: string[] = []

  for (const b of books) {
    const chs = await db.chapter.findMany({
      where: { bookId: b.id },
      select: { id: true, idx: true, content: true, storage: true },
    })
    // 批量更新数组
    const updates: { id: string; content: string }[] = []
    for (const c of chs) {
      totalChapters++
      if (c.content == null) { skippedNull++; continue }
      const before = c.content
      // 默认清洗配置 (adPatterns 走默认; 残片清理在 removeAdLines 内无条件执行)
      const after = cleanContentHtml(before)
      if (after === before) {
        unchangedChapters++
        continue
      }
      cleanedChapters++
      updates.push({ id: c.id, content: after })
      if (sampleChanges.length < 4) {
        const beforeTail = before.slice(-80).replace(/\n/g, '\\n')
        const afterTail = after.slice(-80).replace(/\n/g, '\\n')
        sampleChanges.push(`[${b.name} idx=${c.idx}] BEFORE tail: ${JSON.stringify(beforeTail)} → AFTER tail: ${JSON.stringify(afterTail)}`)
      }
    }
    // 批量更新 (回调事务, 支持 timeout; 数组重载仅支持 isolationLevel)
    if (updates.length) {
      await db.$transaction(
        async (tx) => {
          for (const u of updates) {
            await tx.chapter.update({ where: { id: u.id }, data: { content: u.content } })
          }
        },
        { timeout: 60000 },
      )
    }
    console.log(`[${b.name}] chapters=${chs.length} cleaned=${updates.length}`)
  }

  console.log(`\n=== SUMMARY ===`)
  console.log(`Total chapters scanned: ${totalChapters}`)
  console.log(`Cleaned (changed): ${cleanedChapters}`)
  console.log(`Unchanged: ${unchangedChapters}`)
  console.log(`Skipped (null content): ${skippedNull}`)
  console.log(`\nSample changes:`)
  sampleChanges.forEach((s) => console.log(`  ${s}`))
  await db.$disconnect()
}
main().catch((e) => { console.error(e); process.exit(1) })
