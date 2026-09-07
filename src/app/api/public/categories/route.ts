// 前台分类图文展示 — 非空分类 + 每分类字数最高带封面书作代表(首页 6 分类封面卡)
import { db } from '@/lib/db'
import { ok } from '@/lib/api'
import { withGuard, clampInt } from '../../_lib/http'

/**
 * Task 12-A P2: 替代原 N+1 查询(最多 60 分类 × 2 findFirst = 120 roundtrip)。
 * 改为 3 个总查询: 1) 分类(带 _count) + 2) 带封面的代表书候选池 + 3) 任意代表书候选池。
 * 候选池按 wordCount desc 取前 5000 条, 在 JS 内按 categoryId 去重取首条(等价每分类 top-1)。
 * 极端站点(某分类前 5000 名全无 cover)会回退到第二池 any 第一条, 仍能拿到代表书;
 * 万册站点 5000 条 ≈ 250KB 网络字节, 仍可接受。
 */
const REP_POOL_TAKE = 5000

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    // 返回分类数钳制 1~60(缺省 24), 前台展示取前 6
    const limit = clampInt(url.searchParams.get('limit'), 24, 1, 60)

    // 非空过滤: books:{some:{}} → 空分类不进图文卡
    const cats = await db.category.findMany({
      where: { books: { some: {} } },
      orderBy: { sortOrder: 'asc' },
      take: limit,
      include: { _count: { select: { books: true } } },
    })
    if (cats.length === 0) return ok({ items: [] })

    // 每分类代表书候选池: 优先带封面, 回退任意; 按 wordCount desc 取前 N
    const catIds = cats.map((c) => c.id)
    const [withCover, anyBook] = await Promise.all([
      db.book.findMany({
        where: { categoryId: { in: catIds }, cover: { not: '' } },
        orderBy: { wordCount: 'desc' },
        take: REP_POOL_TAKE,
        select: { id: true, name: true, cover: true, categoryId: true },
      }),
      db.book.findMany({
        where: { categoryId: { in: catIds } },
        orderBy: { wordCount: 'desc' },
        take: REP_POOL_TAKE,
        select: { id: true, name: true, cover: true, categoryId: true },
      }),
    ])

    // 每分类取首条(已按 wordCount desc 排序, 首条即字数最高)
    const withCoverByCat = new Map<string, { id: string; name: string; cover: string }>()
    for (const b of withCover) {
      if (b.categoryId && !withCoverByCat.has(b.categoryId)) {
        withCoverByCat.set(b.categoryId, { id: b.id, name: b.name, cover: b.cover })
      }
    }
    const anyByCat = new Map<string, { id: string; name: string; cover: string }>()
    for (const b of anyBook) {
      if (b.categoryId && !anyByCat.has(b.categoryId)) {
        anyByCat.set(b.categoryId, { id: b.id, name: b.name, cover: b.cover })
      }
    }

    const items = cats.map((c) => ({
      id: c.id,
      name: c.name,
      bookCount: c._count.books,
      rep: withCoverByCat.get(c.id) || anyByCat.get(c.id) || null,
    }))

    return ok({ items })
  })
}
