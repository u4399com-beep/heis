// 单条广告 更新/删除
// PUT    /api/admin/ads/[id]  → 全量字段更新(同 POST 消毒)
// DELETE /api/admin/ads/[id]
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, str, clampInt, httpUrl, validateCuid } from '../../../_lib/http'
import { AD_SLOTS, isAdSlot } from '@/lib/ad-slots'

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)
    const exist = await db.ad.findUnique({ where: { id } })
    if (!exist) return fail('广告不存在', 404)

    const body = await readBody<Record<string, unknown>>(req)
    const slot = body?.slot === undefined ? exist.slot : body.slot
    if (!isAdSlot(slot)) return fail('广告位非法', 400)
    const name = body?.name === undefined ? exist.name : str(body.name, 60).trim()
    if (!name) return fail('广告名称不能为空', 400)
    const type = body?.type === undefined ? exist.type : body.type === 'code' ? 'code' : 'image'

    let content = exist.content
    if (body?.content !== undefined) {
      const s = str(body.content, type === 'code' ? 20_000 : 2000).trim()
      if (type === 'image') {
        if (!s) return fail('图片地址不能为空', 400)
        if (s.startsWith('//')) return fail('站内路径不允许协议相对形式', 400)
        if (!s.startsWith('/') && !httpUrl(s, 2000)) return fail('图片地址必须为 http(s) 外链或 / 开头站内路径', 400)
        content = s
      } else {
        if (!s) return fail('HTML 代码不能为空', 400)
        content = s
      }
    }
    let link = exist.link
    if (body?.link !== undefined) {
      const s = str(body.link, 2000).trim()
      if (s && !httpUrl(s, 2000)) return fail('跳转链接必须为 http(s) 地址', 400)
      link = s
    }

    const def = AD_SLOTS.find((s) => s.id === slot)!
    const width = body?.width === undefined ? exist.width : clampInt(body.width, 0, 0, def.maxW)
    const height = body?.height === undefined ? exist.height : clampInt(body.height, 0, 0, def.maxH)

    const ad = await db.ad.update({
      where: { id },
      data: {
        slot,
        name,
        type,
        content,
        link,
        width: width || def.maxW,
        height: height || Math.round(def.maxH / 2),
        enabled: body?.enabled === undefined ? exist.enabled : body.enabled === true,
        weight: body?.weight === undefined ? exist.weight : clampInt(body.weight, 1, 0, 99),
      },
    })
    return ok(ad)
  })
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!validateCuid(id)) return fail('invalid id', 400)
    try {
      await db.ad.delete({ where: { id } })
      return ok({ id })
    } catch {
      return fail('广告不存在', 404)
    }
  })
}
