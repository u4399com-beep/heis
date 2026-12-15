// 引擎对比 — 单章多引擎(opus/libre/hymt)同文横向对比
// GET  ?bookId=…              → 该书可对比章节列表(有正文的取前 50 章, 附各引擎已存译文数)
// GET  ?chapterId=…           → 章节信息 + 对比任务状态 + 库内各引擎已存译文
// POST { chapterId, engines?, force? } → 启动对比任务(进程内单例, 409 拒绝并发)
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, validateCuid } from '../../../_lib/http'
import { LANG_EN, TranslateEngine, isTranslateEngine, ENGINE_PREFERENCE } from '@/lib/translate'
import { startCompareJob, getCompareJob, CompareJob } from '@/lib/translate-compare'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const bookId = url.searchParams.get('bookId')?.trim() || ''
    const chapterId = url.searchParams.get('chapterId')?.trim() || ''

    // 模式 1: 书籍章节列表(对比面板选章用)
    if (bookId) {
      if (!validateCuid(bookId)) return fail('invalid bookId', 400)
      const book = await db.book.findUnique({ where: { id: bookId }, select: { id: true, name: true } })
      if (!book) return fail('书籍不存在', 404)
      const chapters = await db.chapter.findMany({
        where: { bookId, fetched: true, contentStatus: 'ok' },
        select: { id: true, idx: true, title: true, contentLength: true },
        // 对比场景: 短章节优先(快速出全量结果), 附字数供选择
        orderBy: { contentLength: 'asc' },
        take: 50,
      })
      return ok({ book, chapters })
    }

    // 模式 2: 章节对比详情
    if (chapterId) {
      if (!validateCuid(chapterId)) return fail('invalid chapterId', 400)
      const chapter = await db.chapter.findUnique({
        where: { id: chapterId },
        select: { id: true, idx: true, title: true, content: true, bookId: true },
      })
      if (!chapter) return fail('章节不存在', 404)
      const book = await db.book.findUnique({
        where: { id: chapter.bookId },
        select: { id: true, name: true },
      })

      // 库内已存各引擎译文(供未跑任务时直接查看 / 任务复用)
      const saved = await db.translation.findMany({
        where: { bookId: chapter.bookId, chapterId, lang: LANG_EN, status: 'completed', field: { in: ['title', 'content'] } },
        select: { engine: true, field: true, content: true, ms: true },
      })

      const job = getCompareJob()
      const jobView: CompareJob | null = job && job.chapterId === chapterId ? job : null

      return ok({
        chapter: {
          id: chapter.id,
          idx: chapter.idx,
          title: chapter.title,
          bookId: chapter.bookId,
          bookName: book?.name || '',
          srcContent: chapter.content || '',
          srcChars: (chapter.content || '').replace(/<[^>]+>/g, '').replace(/\s+/g, '').length,
        },
        job: jobView,
        saved: saved.map((r) => ({ engine: r.engine, field: r.field, content: r.content, ms: r.ms })),
      })
    }

    return fail('需要 bookId 或 chapterId 参数', 400)
  })
}

export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody<{ chapterId?: unknown; engines?: unknown; force?: unknown }>(req)
    const chapterId = typeof body?.chapterId === 'string' ? body.chapterId : ''
    if (!validateCuid(chapterId)) return fail('invalid chapterId', 400)

    // engines 缺省 = 全部三引擎按库内优先序(实际执行按 opus→libre→hymt)
    let engines: TranslateEngine[] = [...ENGINE_PREFERENCE]
    if (Array.isArray(body?.engines)) {
      const list = body.engines.filter(isTranslateEngine)
      if (list.length > 0) engines = list
    }

    const force = body?.force === true

    const result = await startCompareJob(chapterId, engines, force)
    if (!result.ok) return fail(result.error, 409)
    return ok({ started: true, job: result.job })
  })
}
