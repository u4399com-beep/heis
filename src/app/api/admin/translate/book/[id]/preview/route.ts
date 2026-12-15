// 译文预览 — 取最新一条已完成翻译的章节(原文标题 + 译文标题 + 译文正文)
// GET /api/admin/translate/book/[id]/preview → { chapterId, idx, srcTitle, title, content, lang } | null
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { withGuard, validateCuid } from '../../../../../_lib/http'
import { LANG_EN } from '@/lib/translate'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)

    // 优先取 pending/completed 之外的最新完成章; 无任何翻译时返回 null(前端提示先启动翻译)
    const row = await db.translation.findFirst({
      where: { bookId: id, lang: LANG_EN, field: 'content', status: 'completed' },
      orderBy: { updatedAt: 'desc' },
      select: { chapterId: true, content: true },
    })
    if (!row) return ok(null)

    const ch = await db.chapter.findUnique({
      where: { id: row.chapterId },
      select: { idx: true, title: true },
    })
    const titleRow = await db.translation.findFirst({
      where: { bookId: id, chapterId: row.chapterId, lang: LANG_EN, field: 'title', status: 'completed' },
      select: { content: true },
    })

    return ok({
      chapterId: row.chapterId,
      idx: ch?.idx ?? null,
      srcTitle: ch?.title || '',
      title: titleRow?.content || '',
      content: row.content,
      lang: LANG_EN,
    })
  })
}
