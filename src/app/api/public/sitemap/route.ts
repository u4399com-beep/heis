// sitemap.xml 生成 (站群: 可带 ?site= 指定站点; URL 按该站伪静态风格生成)
import { db } from '@/lib/db'
import { pseudoPathOf, PSEUDO_DEFAULT_ID, PSEUDO_PARAM_KEY, type PseudoViewKey } from '@/lib/pseudo-styles'
import { withGuard, str, validateCuid } from '../../_lib/http'

/** 风格路径(含 query 风格回退): 书籍/阅读视图地址, 无 site 参数(canonical 落在站点域名根) */
function viewPath(style: string, view: PseudoViewKey, id: string): string {
  if (style !== PSEUDO_DEFAULT_ID) {
    const p = pseudoPathOf(style, view, id)
    if (p) return pseudoPathOfHasParam(style, view) ? p : `${p}?${PSEUDO_PARAM_KEY[view]}=${encodeURIComponent(id)}`
  }
  return `/?view=${view === 'tag' ? 'keyword' : view}&${PSEUDO_PARAM_KEY[view]}=${encodeURIComponent(id)}`
}
function pseudoPathOfHasParam(style: string, view: PseudoViewKey): boolean {
  // php 风格路径无参数 → 调用方补查询串; 其余带参风格的路径已含 id
  return style !== 'php'
}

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
    // URL 形态: 显式站点 → 默认站 → query 原生查询串(sitemap 收录的应是用户可见地址)
    let pseudoStyle = PSEUDO_DEFAULT_ID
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
      if (site?.pseudoStatic) pseudoStyle = site.pseudoStatic
    } else {
      const def = await db.site.findFirst({ where: { isDefault: true }, select: { pseudoStatic: true } })
      if (def?.pseudoStatic) pseudoStyle = def.pseudoStatic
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
    // 动态 id 经 encodeURIComponent 已处理 & ? = 等保留字, 但仍需 xmlEscape 防 < > " 注入
    const entries: string[] = []
    // 首页统一 /?view=home(应用约定 / 为后台入口, 前台首页走查询串; 各风格一致)
    entries.push(`  <url><loc>${xmlEscape(base)}/?view=home</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`)
    for (const b of books) {
      entries.push(`  <url><loc>${xmlEscape(base)}${xmlEscape(viewPath(pseudoStyle, 'book', b.id))}</loc><lastmod>${b.updatedAt.toISOString()}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`)
    }
    for (const c of chapters) {
      entries.push(`  <url><loc>${xmlEscape(base)}${xmlEscape(viewPath(pseudoStyle, 'read', c.id))}</loc><lastmod>${c.updatedAt.toISOString()}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`)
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
