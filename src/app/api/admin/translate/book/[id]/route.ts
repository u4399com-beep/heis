// 管理员翻译触发: 手动把一本书加入翻译队列(与采集收尾的自动翻译共用同一队列)
// POST /api/admin/translate/book/[id] → 入队, 立即返回; body { limit?: N, engine? } 试译前 N 章(缺省全本)
// GET  /api/admin/translate/book/[id]?engine=… → 查询翻译进度(engine 缺省=多引擎去重)
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, validateCuid, clampInt } from '../../../../_lib/http'
import { autoTranslateBook, checkTranslateService, translateProgressMap, isTranslateEngine, TranslateEngine } from '@/lib/translate'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)

    const book = await db.book.findUnique({
      where: { id },
      select: { id: true, name: true, _count: { select: { chapters: { where: { fetched: true } } } } },
    })
    if (!book) return fail('书籍不存在', 404)

    // 进度统计(多引擎去重, 与工作台列表口径一致)
    const progress = (await translateProgressMap({ bookId: id })).get(id) || { translated: 0, pending: 0, failed: 0 }
    const total = book._count.chapters

    const serviceStatus = await checkTranslateService()

    return ok({
      bookId: id,
      bookName: book.name,
      total,
      translated: progress.translated,
      pending: progress.pending,
      failed: progress.failed,
      serviceAvailable: serviceStatus.ok,
      serviceError: serviceStatus.error,
    })
  })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)
    const body = await readBody<{ limit?: unknown; engine?: unknown }>(req)
    // 试译章数: 1~50 钳制(缺省/非法=全本); LL 引擎 CPU 逐章耗时长, 默认建议先小批量试译
    const limit = body?.limit === undefined || body?.limit === null || body?.limit === ''
      ? undefined
      : clampInt(body.limit, 3, 1, 50)
    const engine: TranslateEngine | undefined = isTranslateEngine(body?.engine) ? body.engine : undefined

    const book = await db.book.findUnique({
      where: { id },
      select: { id: true, name: true },
    })
    if (!book) return fail('书籍不存在', 404)

    // 入翻译队列(内部检查服务可用性/翻译时段 + 防重复入队)
    const res = await autoTranslateBook(id, book.name, { limit, engine })
    if (!res.queued) {
      return fail(
        res.reason === '翻译服务不可用'
          ? '翻译服务不可用。请启动 translate-service (cd mini-services/translate-service && bun run dev)'
          : res.reason || '未能加入翻译队列',
        503,
      )
    }

    return ok({
      bookId: id,
      bookName: book.name,
      limit: limit ?? null,
      engine: engine ?? null,
      message: limit ? `已加入翻译队列(试译前 ${limit} 章), 请通过 GET 查询进度` : '已加入翻译队列(全本, 逐章串行), 请通过 GET 查询进度',
      startedAt: new Date().toISOString(),
    })
  })
}
