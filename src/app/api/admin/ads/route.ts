// 广告 CRUD(列表/新建) — slot 白名单 / image 外链或站内路径 / code 为 HTML/JS 片段(仅受信管理员,
// 前台原文渲染且 <script> 会执行)
// GET  /api/admin/ads            → { slots: AdSlotDef[], ads: Ad[] }
// POST /api/admin/ads             → 新建(字段深消毒)
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, str, clampInt, httpUrl } from '../../_lib/http'
import { AD_SLOTS, isAdSlot } from '@/lib/ad-slots'

/** image 型内容: http(s) 外链 | / 开头站内路径 */
function normalizeImageContent(raw: unknown): { value?: string; error?: string } {
  const s = str(raw, 2000).trim()
  if (!s) return { error: '图片地址不能为空' }
  if (s.startsWith('/')) {
    if (s.startsWith('//')) return { error: '站内路径不允许协议相对形式' }
    return { value: s }
  }
  const url = httpUrl(s, 2000)
  if (!url) return { error: '图片地址必须为 http(s) 外链或 / 开头站内路径' }
  return { value: url }
}

/** link 消毒: 空串 | http(s) */
function normalizeLink(raw: unknown): { value?: string; error?: string } {
  const s = str(raw, 2000).trim()
  if (!s) return { value: '' }
  const url = httpUrl(s, 2000)
  if (!url) return { error: '跳转链接必须为 http(s) 地址' }
  return { value: url }
}

/** code 型内容: HTML/JS 片段(受信管理员录入, 前台原文渲染; <script> 挂载后重执行) */
function normalizeCodeContent(raw: unknown): { value?: string; error?: string } {
  const s = str(raw, 20_000)
  if (!s.trim()) return { error: '代码不能为空' }
  return { value: s }
}

export async function GET() {
  return withGuard(async () => {
    const ads = await db.ad.findMany({ orderBy: [{ slot: 'asc' }, { createdAt: 'desc' }] })
    return ok({ slots: AD_SLOTS, ads })
  })
}

export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody<Record<string, unknown>>(req)

    const slot = body?.slot
    if (!isAdSlot(slot)) return fail('广告位非法', 400)
    const name = str(body?.name, 60).trim()
    if (!name) return fail('广告名称不能为空', 400)
    const type = body?.type === 'code' ? 'code' : 'image'

    let content = ''
    if (type === 'image') {
      const r = normalizeImageContent(body?.content)
      if (r.error) return fail(r.error, 400)
      content = r.value!
    } else {
      const r = normalizeCodeContent(body?.content)
      if (r.error) return fail(r.error, 400)
      content = r.value!
    }
    const linkR = normalizeLink(body?.link)
    if (linkR.error) return fail(linkR.error, 400)

    const def = AD_SLOTS.find((s) => s.id === slot)!
    const width = clampInt(body?.width, 0, 0, def.maxW)
    const height = clampInt(body?.height, 0, 0, def.maxH)

    const ad = await db.ad.create({
      data: {
        slot,
        name,
        type,
        content,
        link: linkR.value || '',
        width: width || def.maxW,
        height: height || Math.round(def.maxH / 2),
        enabled: body?.enabled === true,
        weight: clampInt(body?.weight, 1, 0, 99),
      },
    })
    return ok(ad)
  })
}
