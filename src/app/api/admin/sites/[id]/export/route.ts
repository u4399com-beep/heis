// 全站书籍 CSV 导出 (Task 12-A 新功能)
// ============================================================
// GET /api/admin/sites/[id]/export → 流式 CSV(ReadableStream + cursor 分页)
// 表头: id,name,author,category,status,wordCount,sourceUrl,latestChapter,intro
// 文件名: heis-site-<safeSiteName>-YYYYMMDD.csv (RFC5987 UTF-8 编码)
// 含 BOM(\uFEFF) 触发 Excel UTF-8 自动识别; 字段按 RFC4180 转义(逗号/引号/换行 → 双引号包裹, 内部 " → "")
//
// 内存效率: 不一次性 findMany 全表(万册站点数百 MB 字符串撑爆内存), 改 cursor 分页
// 每 500 行一查一推, 常驻内存仅当前 chunk。中间出错 controller.error, 客户端拿到截断流。
// 站点偏移量: 导出语义是"全站书库"备份, 不应用 site.offset 切片(与前台展示语义不同)。
import { db } from '@/lib/db'
import { fail } from '@/lib/api'
import { withGuard } from '../../../../_lib/http'

const CUID_RE = /^[a-z0-9]{20,30}$/i
const CSV_HEADERS = ['id', 'name', 'author', 'category', 'status', 'wordCount', 'sourceUrl', 'latestChapter', 'intro'] as const
const CHUNK = 500

/** RFC4180 字段转义: 含逗号/引号/换行 → 双引号包裹, 内部 " → "" */
function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return ''
  const s = String(v)
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/** RFC5987: UTF-8 文件名用 filename*=UTF-8'' 传输, 另附 ASCII 回退(同 public/download) */
function contentDisposition(name: string): string {
  const encoded = encodeURIComponent(name).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  const asciiFallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'export.csv'
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    // 防御深度: cuid 校验, 防任意字符串进 Prisma where
    if (!CUID_RE.test(id)) return fail('无效的站点 ID', 400)
    const site = await db.site.findUnique({ where: { id } })
    if (!site) return fail('站点不存在', 404)

    const today = new Date()
    const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`
    const safeSiteName = (site.name || 'site').replace(/[^\w-]/g, '_').slice(0, 40) || 'site'
    const fileName = `heis-site-${safeSiteName}-${ymd}.csv`

    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          // BOM: Excel 自动识别 UTF-8 编码, 否则中文乱码
          controller.enqueue(encoder.encode('\uFEFF'))
          // 表头
          controller.enqueue(encoder.encode(CSV_HEADERS.join(',') + '\n'))

          // cursor 分页: 首页 take=N; 后续 skip:1 跳过 cursor 行 + take=N
          let cursorId: string | undefined
          for (;;) {
            const books = await db.book.findMany({
              take: CHUNK,
              ...(cursorId ? { skip: 1, cursor: { id: cursorId } } : {}),
              orderBy: { id: 'asc' },
              include: { category: { select: { name: true } } },
            })
            if (books.length === 0) break
            cursorId = books[books.length - 1].id

            const lines: string[] = []
            for (const b of books) {
              const row = [
                b.id,
                b.name,
                b.author,
                b.category?.name || '',
                b.status,
                String(b.wordCount || 0),
                b.sourceUrl,
                b.latestChapter,
                b.intro || '',
              ]
              lines.push(row.map(csvEscape).join(','))
            }
            controller.enqueue(encoder.encode(lines.join('\n') + '\n'))
            if (books.length < CHUNK) break
          }
          controller.close()
        } catch (e: any) {
          console.error('[sites/export] stream error:', e?.message)
          // controller 可能已 close, error 再抛静默吞
          try { controller.error(e) } catch { /* 已 close */ }
        }
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': contentDisposition(fileName),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
