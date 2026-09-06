// 友链批量操作 — delete / enable / disable
// body: { ids: string[], action: 'delete' | 'enable' | 'disable' }
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { invalidateLinksCache } from '@/lib/links'
import { parseBatchBody } from '../../../_lib/batch'

const ACTIONS = ['delete', 'enable', 'disable'] as const
type Action = (typeof ACTIONS)[number]

export async function POST(req: Request) {
  return withGuard(async () => {
    // 5-A: 改用 _lib/batch.parseBatchBody 统一 ids 消毒(去重/限长 64/上限 500), 删本地重复实现
    const parsed = parseBatchBody(await readBody(req), [...ACTIONS])
    if (!parsed.ok) return fail(parsed.message)
    const { action, ids } = parsed
    const act = action as Action

    const where = { id: { in: ids } }
    let affected = 0
    if (act === 'delete') {
      const r = await db.friendLink.deleteMany({ where })
      affected = r.count
    } else {
      const r = await db.friendLink.updateMany({ where, data: { enabled: act === 'enable' } })
      affected = r.count
    }
    invalidateLinksCache()
    return ok({ affected })
  })
}
