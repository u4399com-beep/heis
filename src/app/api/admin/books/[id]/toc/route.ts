// 书籍目录(管理端)
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { withGuard, clampInt, validateCuid } from '../../../../_lib/http'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('无效的书籍 ID', 400)
    const url = new URL(req.url)
    // 分页边界: page≥1 / size 1~200, 防 skip/take 负数导致 Prisma 500
    // 53-B: page 上限 1_000_000 → 10_000(size 200 × 10K = 200 万 skip 上限远超表行数;
    // SQLite OFFSET O(n) 扫描, 巨大 page 仅制造全表扫描 DoS 面; 与 ap 轮
    // /api/admin/books 列表路由同口径收口, 避免越界 page 制造无谓全表扫描)
    const page = clampInt(url.searchParams.get('page'), 1, 1, 10_000)
    const size = clampInt(url.searchParams.get('size'), 50, 1, 200)

    const book = await db.book.findUnique({ where: { id }, select: { id: true } })
    if (!book) return fail('书籍不存在', 404)

    const [total, chapters] = await Promise.all([
      db.chapter.count({ where: { bookId: id } }),
      db.chapter.findMany({
        where: { bookId: id },
        orderBy: { idx: 'asc' },
        skip: (page - 1) * size,
        take: size,
        select: { id: true, idx: true, title: true, url: true, storage: true, filePath: true, wordCount: true, fetched: true, volume: true, updatedAt: true },
      }),
    ])
    return ok({ total, page, size, chapters })
  })
}
