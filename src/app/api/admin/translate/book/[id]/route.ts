// 管理员翻译触发: 批量翻译一本书的全部章节为英文
// POST /api/admin/translate/book/[id] → 异步启动翻译任务, 立即返回任务信息
// GET  /api/admin/translate/book/[id] → 查询翻译进度
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { withGuard, validateCuid } from '../../../../_lib/http'
import { batchTranslateBook, checkTranslateService, LANG_EN } from '@/lib/translate'

// 进程内单例: 防止同一本书并发批量翻译
const runningBooks = new Set<string>()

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
      isRunning: runningBooks.has(id),
      serviceAvailable: serviceStatus.ok,
      serviceError: serviceStatus.error,
    })
  })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)

    const book = await db.book.findUnique({
      where: { id },
      select: { id: true, name: true },
    })
    if (!book) return fail('书籍不存在', 404)

    // 检查翻译服务是否可用
    const svc = await checkTranslateService()
    if (!svc.ok) {
      return fail(`翻译服务不可用: ${svc.error || 'unknown'}。请启动 translate-service (cd mini-services/translate-service && bun run dev)`, 503)
    }

    // 防并发: 同一本书已在翻译中
    if (runningBooks.has(id)) {
      return fail('该书正在翻译中, 请勿重复触发', 409)
    }

    // 异步启动批量翻译(不阻塞响应)
    runningBooks.add(id)
    const startedAt = Date.now()

    // fire-and-forget: 批量翻译在后台跑, 进度通过 GET 查询
    batchTranslateBook(id, {
      onProgress: (done, total) => {
        // 可选: 进度日志(每 10 章打一条)
        if (done % 10 === 0 || done === total) {
          console.log(`[translate] ${book.name} 翻译进度: ${done}/${total}`)
        }
      },
    })
      .then((result) => {
        const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
        console.log(`[translate] ${book.name} 翻译完成: 总${result.total} 译${result.translated} 跳${result.skipped} 败${result.failed} (${elapsed}s)`)
      })
      .catch((e) => {
        console.error(`[translate] ${book.name} 翻译失败:`, e?.message || e)
      })
      .finally(() => {
        runningBooks.delete(id)
      })

    return ok({
      bookId: id,
      bookName: book.name,
      message: '翻译任务已启动, 请通过 GET 查询进度',
      startedAt: new Date(startedAt).toISOString(),
    })
  })
}
