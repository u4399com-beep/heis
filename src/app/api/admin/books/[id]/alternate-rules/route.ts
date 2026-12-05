// 书籍备用规则管理(多源重修: alternateRuleIds)
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, validateCuid } from '../../../../_lib/http'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!id || !validateCuid(id)) return fail('invalid id', 400)
    const book = await db.book.findUnique({ where: { id }, select: { alternateRuleIds: true, sourceRuleId: true } })
    if (!book) return fail('书籍不存在', 404)
    let altIds: string[] = []
    try { altIds = JSON.parse(book.alternateRuleIds || '[]') } catch { altIds = [] }
    // 附带规则名(便于前端展示)
    const srcIds = book.sourceRuleId ? [book.sourceRuleId] : []
    const allIds = [...new Set([...altIds, ...srcIds])]
    const rules = await db.rule.findMany({ where: { id: { in: allIds } }, select: { id: true, name: true, enabled: true } })
    return ok({ sourceRuleId: book.sourceRuleId, alternateRuleIds: altIds, rules })
  })
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!id || !validateCuid(id)) return fail('invalid id', 400)
    const body = await readBody<{ alternateRuleIds?: string[] }>(req)
    if (!Array.isArray(body.alternateRuleIds)) return fail('alternateRuleIds 必须是数组')
    // 校验: cuid 格式 + 去重 + 去掉主源(备用规则不应等于主源)
    const clean = [...new Set(body.alternateRuleIds.filter((s) => typeof s === 'string' && validateCuid(s)))].slice(0, 10)
    const book = await db.book.findUnique({ where: { id }, select: { sourceRuleId: true } })
    if (!book) return fail('书籍不存在', 404)
    const final = book.sourceRuleId ? clean.filter((r) => r !== book.sourceRuleId) : clean
    await db.book.update({ where: { id }, data: { alternateRuleIds: JSON.stringify(final) } })
    return ok({ alternateRuleIds: final })
  })
}
