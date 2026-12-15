// 管理员翻译触发: 手动把一本书加入翻译队列(与采集收尾的自动翻译共用同一队列)
// POST /api/admin/translate/book/[id] → 入队, 立即返回; body { limit?: N } 试译前 N 章(缺省全本)
// GET  /api/admin/translate/book/[id] → 查询翻译进度
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, validateCuid, clampInt } from '../../../../_lib/http'
import { autoTranslateBook, checkTranslateService, LANG_EN } from '@/lib/translate'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)

    const book = await db.book.findUnique({
      where: { id },
      select: { id: true, name: true, _count: { select: { chapters: { where: { fetched: true } } } } },
    })
    if (!book) return fail('书籍不存在', 404)

    // 统计已翻译章节数
    const translatedCount = await db.translation.count({
      where: { bookId: id, lang: LANG_EN, field: 'content', status: 'completed' },
    })
    const pendingCount = await db.translation.count({
      where: { bookId: id, lang: LANG_EN, field: 'content', status: 'pending' },
    })
    const failedCount = await db.translation.count({
      where: { bookId: id, lang: LANG_EN, field: 'content', status: 'failed' },
    })
    const total = book._count.chapters

    const serviceStatus = await checkTranslateService()

    return ok({
      bookId: id,
      bookName: book.name,
      total,
      translated: translatedCount,
      pending: pendingCount,
      failed: failedCount,
      serviceAvailable: serviceStatus.ok,
      serviceError: serviceStatus.error,
    })
  })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)
    const body = await readBody<{ limit?: unknown }>(req)
    // 试译章数: 1~50 钳制(缺省/非法=全本); LL 引擎 CPU 逐章耗时长, 默认建议先小批量试译
    const limit = body?.limit === undefined || body?.limit === null || body?.limit === ''
      ? undefined
      : clampInt(body.limit, 3, 1, 50)

    const book = await db.book.findUnique({
      where: { id },
      select: { id: true, name: true },
    })
    if (!book) return fail('书籍不存在', 404)

    // 入翻译队列(内部检查服务可用性 + 防重复入队)
    const queued = await autoTranslateBook(id, book.name, { limit })
    if (!queued) {
      return fail('翻译服务不可用。请启动 translate-service (cd mini-services/translate-service && bun run dev)', 503)
    }

    return ok({
      bookId: id,
      bookName: book.name,
      limit: limit ?? null,
      message: limit ? `已加入翻译队列(试译前 ${limit} 章), 请通过 GET 查询进度` : '已加入翻译队列(全本, 逐章串行), 请通过 GET 查询进度',
      startedAt: new Date().toISOString(),
    })
  })
}
