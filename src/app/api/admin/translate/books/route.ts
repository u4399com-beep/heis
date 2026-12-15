// 翻译书籍列表(带进度统计) — 内容翻译工作台数据源
// GET /api/admin/translate/books?engine=opus|hymt|libre
//   → [{ id, name, author, chaptersTotal, translated, pending, failed }]
//   engine 缺省 = 任一引擎已完成即算已译(多引擎去重); 传参只统计该引擎
import { db } from '@/lib/db'
import { ok } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { isTranslateEngine, TranslateEngine, translateProgressMap } from '@/lib/translate'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const engineParam = url.searchParams.get('engine')?.trim() || ''
    const engine: TranslateEngine | undefined = isTranslateEngine(engineParam) ? engineParam : undefined

    // 有已采章节的书才可翻译
    const books = await db.book.findMany({
      where: { chapters: { some: { fetched: true } } },
      select: {
        id: true,
        name: true,
        author: true,
        _count: { select: { chapters: { where: { fetched: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    })

    // 章节级 content 翻译按书聚合(多引擎去重/按引擎过滤)
    const byBook = await translateProgressMap({}, engine)

    return ok(
      books.map((b) => ({
        id: b.id,
        name: b.name,
        author: b.author,
        chaptersTotal: b._count.chapters,
        ...(byBook.get(b.id) || { translated: 0, pending: 0, failed: 0 }),
      })),
    )
  })
}
