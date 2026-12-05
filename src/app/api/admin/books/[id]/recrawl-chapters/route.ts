// 多源重修: 对书籍非 ok 章节按备用规则(alternateRuleIds)换源重采
// 对标关关 UpdateChapter_replace_chongxiu — 保留章节结构(idx/title), 只替换 content
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { withGuard, validateCuid } from '../../../../_lib/http'
import { parseRuleConfig } from '@/lib/crawl/types'
import { fetchPage } from '@/lib/crawl/fetcher'
import { parseContent } from '@/lib/crawl/parser'
import { cleanContentHtml } from '@/lib/crawl/cleaner'

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!id || !validateCuid(id)) return fail('invalid id', 400)
    const book = await db.book.findUnique({
      where: { id },
      select: { id: true, name: true, sourceRuleId: true, alternateRuleIds: true, storageMode: true },
    })
    if (!book) return fail('书籍不存在', 404)

    // 备用规则列表
    let altIds: string[] = []
    try { altIds = JSON.parse(book.alternateRuleIds || '[]') } catch { altIds = [] }
    if (altIds.length === 0) return fail('未配置备用规则(alternateRuleIds), 请先在书籍编辑页添加')

    // 待重修章节: contentStatus != ok
    const bad = await db.chapter.findMany({
      where: { bookId: id, contentStatus: { not: 'ok' } },
      select: { id: true, idx: true, title: true, url: true },
      take: 200,
    })
    if (bad.length === 0) return ok({ scanned: 0, repaired: 0, skipped: 0, total: 0, log: [], message: '无非 ok 章节, 无需重修' })

    // 加载备用规则
    const rules = await db.rule.findMany({ where: { id: { in: altIds }, enabled: true } })
    if (rules.length === 0) return fail('备用规则不存在或已禁用')

    let scanned = 0
    let repaired = 0
    let skipped = 0
    const log: string[] = []
    const minLen = 50 // 重修最低字数门槛

    for (const rule of rules) {
      if (repaired >= bad.length) break // 全修完即止
      const cfg = parseRuleConfig(rule.config)
      if (!cfg.content?.fields?.content) continue
      for (const ch of bad) {
        if (repaired >= bad.length) break
        scanned++
        // 已修过的跳过(本轮可能已被前一个规则修好)
        const cur = await db.chapter.findUnique({ where: { id: ch.id }, select: { contentStatus: true } })
        if (cur?.contentStatus === 'ok') { repaired++; continue }
        if (!ch.url) { skipped++; continue }
        try {
          // 用备用规则抓正文: 直抓原 URL(适用换清洗规则/换 fetch 配置的场景)
          const res = await fetchPage(ch.url, cfg.fetch)
          if (res.blocked || !res.html) { skipped++; continue }
          const parsed = await parseContent(ch.url, res.html, cfg.content, cfg.fetch)
          const cleaned = cleanContentHtml(parsed.content, cfg.clean)
          const plainLen = cleaned.replace(/<[^>]+>/g, '').replace(/&[a-z]+;/gi, '').replace(/\s+/g, '').length
          if (plainLen < minLen) { skipped++; continue }
          // 重修: 只替换 content, 不变 idx/title(对标关关 chongxiu)
          await db.chapter.update({
            where: { id: ch.id },
            data: {
              content: book.storageMode === 'txt' ? undefined : cleaned,
              wordCount: plainLen,
              fetched: true,
              contentStatus: 'ok',
              contentLength: plainLen,
              sourceRuleId: rule.id,
            },
          })
          repaired++
          log.push(`✓ [${rule.name}] 第${ch.idx}章 ${ch.title.slice(0, 30)} 重修成功 (${plainLen}字)`)
        } catch (e: any) {
          skipped++
          log.push(`✗ [${rule.name}] 第${ch.idx}章 重修失败: ${String(e?.message || e).slice(0, 80)}`)
        }
      }
    }

    return ok({ scanned, repaired, skipped, total: bad.length, log: log.slice(0, 20) })
  })
}
