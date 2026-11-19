// ============================================================
// 批量数据清洗脚本 — 对已入库的全部书籍/章节重新跑清洗
// 用法: bun run scripts/clean-existing-data.ts
//
// 清洗范围:
//   1. 书籍字段: name/author/intro/latestChapter → cleanTextField/cleanIntro
//   2. 章节标题: title → cleanChapterTitle
//   3. 章节正文: content → cleanContentHtml (含 <br>→<p> 转换 + 广告正则)
//
// 每本书按其 sourceRuleId 取对应规则的 clean.adPatterns;
// 无 sourceRuleId 的(测试数据/手动入库)用 DEFAULT_CLEAN_CONFIG 兜底
// ============================================================
import { db } from '../src/lib/db'
import { parseRuleConfig, DEFAULT_CLEAN_CONFIG, type CleanConfig } from '../src/lib/crawl/types'
import { cleanTextField, cleanIntro, cleanChapterTitle, cleanContentHtml } from '../src/lib/crawl/cleaner'
import { readChapterTxt, saveChapterTxt } from '../src/lib/crawl/storage'

async function main() {
  // 1. 加载所有规则, 构建 ruleId → CleanConfig 映射
  const rules = await db.rule.findMany({ select: { id: true, config: true, name: true } })
  const cleanMap = new Map<string, CleanConfig>()
  for (const r of rules) {
    const cfg = parseRuleConfig(r.config)
    cleanMap.set(r.id, cfg.clean)
    console.log(`规则: ${r.name} → adPatterns: ${cfg.clean.adPatterns.length}条`)
  }
  const defaultClean = DEFAULT_CLEAN_CONFIG
  console.log(`共 ${rules.length} 条规则, 默认 adPatterns: ${defaultClean.adPatterns.length}条\n`)

  // 2. 清洗书籍字段
  const books = await db.book.findMany({
    select: { id: true, name: true, author: true, intro: true, latestChapter: true, sourceRuleId: true, sourceUrl: true },
  })
  console.log(`=== 清洗书籍 (${books.length} 本) ===`)
  let booksUpdated = 0
  for (const b of books) {
    const clean = (b.sourceRuleId && cleanMap.get(b.sourceRuleId)) || defaultClean
    const adPats = clean.adPatterns

    const cleanedName = cleanTextField(b.name, 120, adPats)
    const cleanedAuthor = cleanTextField(b.author, 60, adPats) || '佚名'
    const cleanedIntro = cleanIntro(b.intro, 2000, adPats)
    const cleanedLatest = b.latestChapter
      ? (cleanChapterTitle(b.latestChapter, cleanedName, adPats) === '未命名章节' ? '' : cleanChapterTitle(b.latestChapter, cleanedName, adPats).slice(0, 100))
      : ''

    // 只在有变化时 update
    if (cleanedName !== b.name || cleanedAuthor !== b.author || cleanedIntro !== b.intro || cleanedLatest !== b.latestChapter) {
      await db.book.update({
        where: { id: b.id },
        data: { name: cleanedName, author: cleanedAuthor, intro: cleanedIntro, latestChapter: cleanedLatest },
      })
      booksUpdated++
      if (booksUpdated <= 10) console.log(`  ✓ ${b.name} → ${cleanedName}`)
    }
  }
  console.log(`书籍清洗完成: ${booksUpdated}/${books.length} 本有更新\n`)

  // 3. 清洗章节标题 + 正文
  // 按 bookId 分批处理, 避免 235 章一次性加载
  const bookIds = [...new Set(books.map((b) => b.id))]
  console.log(`=== 清洗章节 (${bookIds.length} 本书) ===`)
  let chaptersUpdated = 0
  let chaptersScanned = 0

  for (const bookId of bookIds) {
    const book = books.find((b) => b.id === bookId)!
    const clean = (book.sourceRuleId && cleanMap.get(book.sourceRuleId)) || defaultClean
    const adPats = clean.adPatterns
    const bookName = cleanTextField(book.name, 120, adPats)

    const chapters = await db.chapter.findMany({
      where: { bookId },
      select: { id: true, title: true, content: true, storage: true, filePath: true, idx: true },
      orderBy: { idx: 'asc' },
    })

    for (const ch of chapters) {
      chaptersScanned++
      const cleanedTitle = cleanChapterTitle(ch.title, bookName, adPats)
      let updateData: { title?: string; content?: string } = {}
      let needUpdate = false

      if (cleanedTitle !== ch.title && cleanedTitle !== '未命名章节') {
        updateData.title = cleanedTitle
        needUpdate = true
      }

      // 正文清洗
      if (ch.storage === 'db') {
        if (ch.content) {
          const cleanedContent = cleanContentHtml(ch.content, clean)
          if (cleanedContent !== ch.content) {
            updateData.content = cleanedContent
            needUpdate = true
          }
        }
      } else if (ch.storage === 'txt' && ch.filePath) {
        // txt 模式: 从文件读取, 清洗, 写回
        const raw = await readChapterTxt(ch.filePath)
        if (raw) {
          // 去标题行后清洗正文
          const lines = raw.split('\n')
          const titleLine = lines[0] || ''
          const bodyHtml = lines.slice(1).join('\n')
          const cleanedContent = cleanContentHtml(bodyHtml, clean)
          const cleanedTitleFromTxt = cleanChapterTitle(titleLine, bookName, adPats)
          // 写回文件 (标题行 + 清洗后正文)
          if (cleanedContent !== bodyHtml || cleanedTitleFromTxt !== titleLine) {
            await saveChapterTxt(bookId, ch.idx, cleanedTitleFromTxt || titleLine, cleanedContent)
            if (cleanedTitleFromTxt !== ch.title && cleanedTitleFromTxt !== '未命名章节') {
              updateData.title = cleanedTitleFromTxt
              needUpdate = true
            }
          }
        }
      }

      if (needUpdate) {
        await db.chapter.update({ where: { id: ch.id }, data: updateData })
        chaptersUpdated++
        if (chaptersUpdated <= 10) {
          console.log(`  ✓ [${bookName}] ${ch.title?.slice(0, 30)} → ${updateData.title?.slice(0, 30) || '(title不变)'} content: ${updateData.content ? '已清洗' : '不变'}`)
        }
      }
    }
  }
  console.log(`\n章节清洗完成: ${chaptersUpdated}/${chaptersScanned} 章有更新`)
  console.log(`\n=== 总计 ===`)
  console.log(`书籍: ${booksUpdated}/${books.length} 更新`)
  console.log(`章节: ${chaptersUpdated}/${chaptersScanned} 更新`)
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
