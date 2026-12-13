// 关键词独立访问页 — 下拉关键词作为关联词, 页面均指向主书籍信息页
import { db } from '@/lib/db'
import { ok } from '@/lib/api'
import { withGuard, str } from '../../_lib/http'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const kw = str(url.searchParams.get('kw'), 100).trim()
    const tag = (str(url.searchParams.get('tag'), 100).trim() || kw).slice(0, 100)

    if (!tag) return ok({ tag: '', book: null, related: [] })

    // 主书籍: 命中该标签的书籍(按词频); 无封面书一律不进图文区 → relation filter
    // 直接过滤掉无封面书的 tag 记录(to-one include.where Prisma 不支持, 用关系过滤等价实现)
    const hits = await db.bookTag.findMany({
      where: { tag, book: { cover: { not: '' } } },
      orderBy: { hits: 'desc' },
      include: { book: { include: { category: true } } },
      take: 10,
    })

    // 相关词: 同一本书的其他标签(命中均已保证有封面)
    const mainBook = hits[0]?.book ?? null
    let related: string[] = []
    if (mainBook) {
      const tags = await db.bookTag.findMany({
        where: { bookId: mainBook.id, tag: { not: tag } },
        orderBy: { hits: 'desc' },
        take: 16,
      })
      related = tags.map((t) => t.tag)
    }

    return ok({
      tag,
      book: mainBook
        ? {
            id: mainBook.id,
            name: mainBook.name,
            author: mainBook.author,
            intro: (mainBook.intro || '').slice(0, 200),
            cover: mainBook.cover,
            status: mainBook.status,
            wordCount: mainBook.wordCount,
            category: mainBook.category?.name || '未分类',
          }
        : null,
      otherBooks: hits.slice(1).map((h) => ({ id: h.book.id, name: h.book.name, author: h.book.author })),
      related,
    })
  })
}
