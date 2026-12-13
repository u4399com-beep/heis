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

    // 主书籍: 命中该标签的书籍(按词频); 无封面书一律不进图文区 → include.book 加
    // cover 过滤(to-one 关系 include.where 不匹配则 book 为 null, 不占位不展示)
    const hits = await db.bookTag.findMany({
      where: { tag },
      orderBy: { hits: 'desc' },
      include: { book: { where: { cover: { not: '' } }, include: { category: true } } },
      take: 10,
    })

    // 相关词: 同一本书的其他标签(mainBook 取首个有封面命中, 空命中已被过滤)
    const mainBook = hits.find((h) => h.book)?.book ?? null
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
      otherBooks: hits.filter((h) => h.book).slice(1).map((h) => ({ id: h.book!.id, name: h.book!.name, author: h.book!.author })),
      related,
    })
  })
}
