// sitemap.xml 生成 (站群: 可带 ?site= 指定站点)
import { db } from '@/lib/db'
import { withGuard, str, validateCuid } from '../../_lib/http'

/** 站点域名 → 安全的 https base (仅接受合法域名格式, 防注入非法URL) */
function siteBase(domain: string): string | null {
  const d = domain.trim().toLowerCase()
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/.test(d)) return null
  return `https://${d}`
}

/** 40-B: XML 文本节点转义 — 防 b.id/c.id 含 `&`/`<`/`>`/`"` 触发 XML 注入
 * (当前 cuid 格式仅 [a-z0-9] 安全, 但 cuid 生成器换 base32 含特殊字符即注入面) */
function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const siteId = str(url.searchParams.get('site'), 64).trim()
    let base = url.origin
    if (siteId) {
      // cuid 早退: 防任意字符串打 DB findUnique(探测/DoS 面)
      if (!validateCuid(siteId)) {
        return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>', {
          status: 400,
          headers: { 'Content-Type': 'application/xml; charset=utf-8' },
        })
      }
      const site = await db.site.findUnique({ where: { id: siteId } })
      const custom = site?.domain && site.domain !== 'localhost:3000' ? siteBase(site.domain) : null
      if (custom) base = custom
    }

    const books = await db.book.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 5000,
      select: { id: true, updatedAt: true },
    })
    const chapters = await db.chapter.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 5000,
      select: { id: true, updatedAt: true },
    })

    // base 自身经 siteBase 域名正则校验 (仅 [a-z0-9.-]) 或 url.origin 框架控制, 无需转义;
    // 动态 b.id/c.id 经 encodeURIComponent 已处理 & ? = 等保留字, 但仍需 xmlEscape 防 < > " 注入
    const entries: string[] = []
    entries.push(`  <url><loc>${xmlEscape(base)}/?view=home</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`)
    for (const b of books) {
      entries.push(`  <url><loc>${xmlEscape(base)}/?view=book&amp;id=${encodeURIComponent(b.id)}</loc><lastmod>${b.updatedAt.toISOString()}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`)
    }
    for (const c of chapters) {
      entries.push(`  <url><loc>${xmlEscape(base)}/?view=read&amp;chapter=${encodeURIComponent(c.id)}</loc><lastmod>${c.updatedAt.toISOString()}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`)
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>`
    return new Response(xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=600',
      },
    })
  })
}
