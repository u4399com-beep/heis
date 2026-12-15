// 译文另存为 TXT 下载 — 章节级译文按序拼接为可分发文件
// GET /api/admin/translate/book/[id]/export → text/plain 附件(bookName-en.txt)
// 只含已完成翻译的章节(头部注明引擎与产出时间); 原文章节以占位行标注跳过
import { db } from '@/lib/db'
import { fail } from '@/lib/api'
import { withGuard, validateCuid } from '../../../../../_lib/http'
import { LANG_EN, TRANSLATE_SERVICE_URL } from '@/lib/translate'

function htmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[\s>]/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)

    const book = await db.book.findUnique({
      where: { id },
      select: { name: true, author: true },
    })
    if (!book) return fail('书籍不存在', 404)

    // 章节序 + 译文正文(content) + 译文标题(title 行单独存)
    const chapters = await db.chapter.findMany({
      where: { bookId: id, fetched: true },
      select: { id: true, idx: true, title: true },
      orderBy: { idx: 'asc' },
    })
    const rows = await db.translation.findMany({
      where: { bookId: id, lang: LANG_EN, status: 'completed' },
      select: { chapterId: true, field: true, content: true },
    })
    const titleMap = new Map<string, string>()
    const contentMap = new Map<string, string>()
    for (const r of rows) {
      if (r.field === 'content') contentMap.set(r.chapterId, r.content)
      else if (r.field === 'title') titleMap.set(r.chapterId, r.content)
    }

    const svc = await fetch(`${TRANSLATE_SERVICE_URL}/health`)
      .then((r) => r.json() as Promise<{ defaultEngine?: string }>)
      .catch(() => ({ defaultEngine: '' as string }))
    const engineLabel = svc.defaultEngine === 'hymt' ? 'HY-MT1.5-1.8B (本地GGUF)' : svc.defaultEngine === 'opus' ? 'OPUS-MT (本地)' : '本地翻译'

    const lines: string[] = []
    lines.push(`《${book.name}》`)
    lines.push(`作者: ${book.author || '佚名'}`)
    lines.push(`译者: ${engineLabel}`)
    lines.push(`语言: English (EN)`)
    lines.push(`导出时间: ${new Date().toISOString()}`)
    lines.push('')
    let done = 0
    for (const ch of chapters) {
      const content = contentMap.get(ch.id)
      lines.push(`──────────────────────────`)
      if (content) {
        done++
        lines.push(`Chapter ${ch.idx}. ${titleMap.get(ch.id) || htmlToPlain(ch.title)}`)
        lines.push('')
        lines.push(htmlToPlain(content))
      } else {
        lines.push(`Chapter ${ch.idx}. ${ch.title} [ untranslated ]`)
      }
      lines.push('')
    }
    lines.push(`──────────────────────────`)
    lines.push(`(全文完 · 已译 ${done}/${chapters.length} 章)`)

    const body = lines.join('\n')
    const filename = `${(book.name || 'book').replace(/[\\/:*?"<>|\s]+/g, '_')}-${LANG_EN}.txt`
    return new Response(body, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      },
    })
  })
}
