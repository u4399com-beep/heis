// 翻译书籍列表(带进度统计) — 内容翻译工作台数据源
// GET /api/admin/translate/books → [{ id, name, author, chaptersTotal, translated, pending, failed }]
import { db } from '@/lib/db'
import { ok } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { LANG_EN } from '@/lib/translate'

export async function GET() {
  return withGuard(async () => {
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

    // 章节级 content 翻译按书聚合计数(status 三态)
    const grouped = await db.translation.groupBy({
      by: ['bookId', 'status'],
      where: { lang: LANG_EN, field: 'content' },
      _count: { _all: true },
    })
    const byBook = new Map<string, { translated: number; pending: number; failed: number }>()
    for (const g of grouped) {
      const cur = byBook.get(g.bookId) || { translated: 0, pending: 0, failed: 0 }
      if (g.status === 'completed') cur.translated = g._count._all
      else if (g.status === 'pending') cur.pending = g._count._all
      else if (g.status === 'failed') cur.failed = g._count._all
      byBook.set(g.bookId, cur)
    }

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
