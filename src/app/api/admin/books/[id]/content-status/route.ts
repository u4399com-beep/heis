// 书籍章节内容完整性状态统计(对标关关 checktxt)
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { withGuard } from '../../../../_lib/http'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!id) return fail('缺少id')
    const groups = await db.chapter.groupBy({
      by: ['contentStatus'],
      where: { bookId: id },
      _count: true,
    })
    const total = await db.chapter.count({ where: { bookId: id } })
    const stats: Record<string, number> = {}
    for (const g of groups) stats[g.contentStatus] = g._count
    return ok({ total, stats: { ok: 0, empty: 0, truncated: 0, failed: 0, ...stats } })
  })
}
