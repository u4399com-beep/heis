// 译文预览 — 取已完成翻译的章节(原文标题 + 译文标题 + 译文正文)
// GET /api/admin/translate/book/[id]/preview?engine=… → { chapterId, idx, srcTitle, title, content, lang, engine, engineLabel } | null
// 章节取"最近更新完成"的一章; 同章多引擎译文按 ENGINE_PREFERENCE(hymt>libre>opus) 择优;
// 传 engine 参数则锁定引擎(仅取该引擎行)
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { withGuard, validateCuid } from '../../../../../_lib/http'
import { LANG_EN, pickPreferredRow, isTranslateEngine, TranslateEngine, ENGINE_LABELS } from '@/lib/translate'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)

    const url = new URL(req.url)
    const engineParam = url.searchParams.get('engine')?.trim() || ''
    const enginePin: TranslateEngine | undefined = isTranslateEngine(engineParam) ? engineParam : undefined

    // 该书全部已完成正文译文行(按 updatedAt desc; rows 有 updatedAt 但未 select, 用 findMany 保序)
    const rows = await db.translation.findMany({
      where: {
        bookId: id,
        lang: LANG_EN,
        field: 'content',
        status: 'completed',
        ...(enginePin ? { engine: enginePin } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: { chapterId: true, content: true, engine: true, status: true },
    })
    if (rows.length === 0) return ok(null)

    // 最近完成的章节 = 排序后首个 chapterId; 该章多引擎行择优
    const latestChapterId = rows[0].chapterId
    const chapterRows = rows.filter((r) => r.chapterId === latestChapterId)
    const preferred = enginePin
      ? chapterRows.find((r) => r.engine === enginePin)
      : pickPreferredRow(chapterRows)
    if (!preferred) return ok(null)

    const ch = await db.chapter.findUnique({
      where: { id: latestChapterId },
      select: { idx: true, title: true },
    })
    const titleRows = await db.translation.findMany({
      where: { bookId: id, chapterId: latestChapterId, lang: LANG_EN, field: 'title', status: 'completed' },
      select: { content: true, engine: true, status: true },
    })
    const titleRow = enginePin
      ? titleRows.find((r) => r.engine === enginePin)
      : pickPreferredRow(titleRows)

    return ok({
      chapterId: latestChapterId,
      idx: ch?.idx ?? null,
      srcTitle: ch?.title || '',
      title: titleRow?.content || '',
      content: preferred.content,
      lang: LANG_EN,
      engine: preferred.engine,
      engineLabel: ENGINE_LABELS[preferred.engine as TranslateEngine] || preferred.engine,
    })
  })
}
