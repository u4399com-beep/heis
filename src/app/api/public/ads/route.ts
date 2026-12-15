// 前台广告投放 — GET /api/public/ads?slot=home_hero → 单条(加权随机) | null
// 同 slot 多条启用按 weight 加权随机; 无启用广告返回 null(前端不渲染容器)。
// no-store: 每次请求独立随机, 轮换展示。
import { db } from '@/lib/db'
import { fail } from '@/lib/api'
import { withGuard } from '../../_lib/http'
import { isAdSlot } from '@/lib/ad-slots'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const slot = url.searchParams.get('slot')?.trim() || ''
    if (!isAdSlot(slot)) return fail('slot 非法', 400)

    const ads = await db.ad.findMany({
      where: { slot, enabled: true },
      select: { id: true, type: true, content: true, link: true, width: true, height: true, weight: true },
    })
    if (ads.length === 0) {
      return new Response(JSON.stringify({ ok: true, data: null }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }

    // 加权随机(weight 0 按均权 1 计)
    const total = ads.reduce((a, ad) => a + Math.max(1, ad.weight), 0)
    let roll = Math.random() * total
    let picked = ads[ads.length - 1]
    for (const ad of ads) {
      roll -= Math.max(1, ad.weight)
      if (roll <= 0) { picked = ad; break }
    }

    return new Response(JSON.stringify({ ok: true, data: picked }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  })
}
