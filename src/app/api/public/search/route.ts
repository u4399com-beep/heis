// 前台搜索 + ?lang= 语种本地化
import { db } from '@/lib/db'
import { ok } from '@/lib/api'
import { filterUsableCovers } from '@/lib/crawl/cover-guard'
import { withGuard, likeSafe, clampInt } from '../../_lib/http'
import { parsePublicLang, localizeBookList } from '@/lib/translate'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const q = likeSafe(url.searchParams.get('q'), 64)
    // limit 边界: 1~50, 防 take 负数导致 Prisma 500
    const limit = clampInt(url.searchParams.get('limit'), 20, 1, 50)
    // 空搜索词短路返回空结果(不报 400, 让前端直接渲染空态)
    if (!q.trim()) return ok({ q, books: [], total: 0, relatedTags: [] })

    const books = await db.book.findMany({
      where: {
        // 无封面书一律不进图文区(与 books 路由同口径, cover String @default("") 永不为 null)
        cover: { not: '' },
        OR: [
          { name: { contains: q } },
          { author: { contains: q } },
          { intro: { contains: q } },
          { keywords: { contains: q } },
        ],
      },
      orderBy: { wordCount: 'desc' },
      take: limit,
      include: { category: true },
    })
    // 相关搜索词(来自下拉关键词库)
    const relatedTags = await db.bookTag.findMany({
      where: { tag: { contains: q } },
      take: 12,
      include: { book: { select: { id: true, name: true } } },
    })
    // 文件级兜底(与 books 路由同口径): 占位图/文件缺失的封面不进图文区
    const usableBooks = await filterUsableCovers(books)
    const lang = parsePublicLang(url.searchParams.get('lang'))
    const localized = lang === 'zh-CN' ? usableBooks : await localizeBookList(usableBooks, lang)
    return ok({
      q,
      books: localized.map((b) => ({
        id: b.id, name: b.name, author: b.author, intro: (b.intro || '').slice(0, 150),
        cover: b.cover, status: b.status, wordCount: b.wordCount,
        category: b.category?.name || '未分类',
      })),
      relatedTags: relatedTags.map((t) => ({ tag: t.tag, bookId: t.book.id, bookName: t.book.name })),
    })
  })
}
