// 目录序号体检 + 倒序修复(管理端)
//   GET  ?ids=a,b        → 体检: 返回判定为"目录倒序"的书(不写库)
//   POST { ids?: [..] } → 修复: 对判定为倒序的书翻转 idx(传 ids 也逐本复核, 非倒序进 skipped)
// 背景/判定规则/翻转算法见 @/lib/crawl/toc-repair
import { ok, fail, readBody } from '@/lib/api'
import { repairTocOrder, scanTocOrder } from '@/lib/crawl/toc-repair'
import { withGuard, validateCuid, isPlainObject } from '../../../_lib/http'

/** ids 参数解析: 缺省/空 → undefined(全库); 非数组/非法 cuid → null(拒绝) */
function parseIds(raw: unknown): string[] | undefined | null {
  if (raw === undefined || raw === null) return undefined
  const arr = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(',') : null)
  if (!arr) return null
  const ids = (arr as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
  if (ids.length > 200) return null
  if (ids.length === 0) return undefined
  if (!ids.every((id) => validateCuid(id))) return null
  return ids
}

export async function GET(req: Request) {
  return withGuard(async () => {
    const ids = parseIds(new URL(req.url).searchParams.get('ids'))
    if (ids === null) return fail('ids 参数无效')
    const { issues, scanned } = await scanTocOrder(ids)
    return ok({ issues, scanned })
  })
}

export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody<unknown>(req)
    const ids = isPlainObject(body) ? parseIds(body.ids) : undefined
    if (ids === null) return fail('ids 参数无效')
    try {
      const res = await repairTocOrder(ids)
      return ok(res)
    } catch (e) {
      return fail(e instanceof Error ? e.message : '修复失败', 409)
    }
  })
}
