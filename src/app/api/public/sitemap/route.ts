// sitemap.xml 生成 (站群: 可带 ?site= 指定站点; URL 按该站伪静态风格生成)
// 分页索引: URL 总数 ≤ 45,000(单文件上限 50,000 留余量)时输出单 urlset;
// 超出时 /sitemap.xml 输出 sitemapindex, 子文件 /sitemap.xml?page=N 各 ≤45,000 条 ——
// 大库(数万章节)不再被 take:5000 截断, 全部章节可被搜索引擎发现。
import { db } from '@/lib/db'
import { pseudoPathOf, PSEUDO_DEFAULT_ID, PSEUDO_PARAM_KEY, type PseudoViewKey } from '@/lib/pseudo-styles'
import { withGuard, str, clampInt, validateCuid } from '../../_lib/http'

/** 单个 sitemap 文件 URL 上限(协议硬上限 50,000, 留 10% 余量给后续新增) */
const SITEMAP_CAP = 45_000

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

function xmlResponse(body: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
    },
  })
}

const EMPTY_URLSET = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const siteId = str(url.searchParams.get('site'), 64).trim()
    // page 缺省 0 = 自动(单文件或索引); 显式页码 1~1000(45,000×1000 已远超协议)
    const page = clampInt(url.searchParams.get('page'), 0, 0, 1000)
    let base = url.origin
    // URL 形态: 显式站点 → 默认站 → query 原生查询串(sitemap 收录的应是用户可见地址)
    let pseudoStyle = PSEUDO_DEFAULT_ID
    if (siteId) {
      // cuid 早退: 防任意字符串打 DB findUnique(探测/DoS 面)
      if (!validateCuid(siteId)) {
        return new Response(EMPTY_URLSET, { status: 400, headers: { 'Content-Type': 'application/xml; charset=utf-8' } })
      }
      const site = await db.site.findUnique({ where: { id: siteId } })
      const custom = site?.domain && site.domain !== 'localhost:3000' ? siteBase(site.domain) : null
      if (custom) base = custom
      if (site?.pseudoStatic) pseudoStyle = site.pseudoStatic
    } else {
      const def = await db.site.findFirst({ where: { isDefault: true }, select: { pseudoStatic: true } })
      if (def?.pseudoStatic) pseudoStyle = def.pseudoStatic
    }

    // 序列: [首页, 书籍(按 updatedAt desc), 章节(按 updatedAt desc)]; 切片跨查询拼接
    const [booksCount, chaptersCount] = await Promise.all([db.book.count(), db.chapter.count()])
    const total = 1 + booksCount + chaptersCount
    const pages = Math.max(1, Math.ceil(total / SITEMAP_CAP))

    // 无页码且单文件装得下 → 原生 urlset(小站历史行为不变, 搜索引擎/llms.txt 引用零影响)
    if (page === 0 && total <= SITEMAP_CAP) {
      const [books, chapters] = await Promise.all([
        db.book.findMany({ orderBy: { updatedAt: 'desc' }, take: SITEMAP_CAP, select: { id: true, updatedAt: true } }),
        db.chapter.findMany({ orderBy: { updatedAt: 'desc' }, take: SITEMAP_CAP, select: { id: true, updatedAt: true } }),
      ])
      return xmlResponse(buildUrlset(base, pseudoStyle, books, chapters))
    }

    // 无页码且单文件装不下 → sitemapindex(子文件按页分片)
    if (page === 0) {
      const items = Array.from({ length: pages }, (_, i) => {
        const loc = `${base}/sitemap.xml?page=${i + 1}`
        return `  <sitemap><loc>${xmlEscape(loc)}</loc></sitemap>`
      })
      return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</sitemapindex>`)
    }

    // 指定页: 序列切片 [ (page-1)*CAP, page*CAP ) → 首页/书籍/章节三段分别查询
    const cur = Math.min(Math.max(1, page), pages)
    const start = (cur - 1) * SITEMAP_CAP
    const end = Math.min(total, start + SITEMAP_CAP)
    let i = start
    const entries: string[] = []
    // 首页统一 /?view=home(应用约定 / 为后台入口, 前台首页走查询串; 各风格一致)
    if (i < 1 && i < end) {
      entries.push(`  <url><loc>${xmlEscape(base)}/?view=home</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`)
      i++
    }
    // 书籍段 [1, 1+booksCount)
    if (i < 1 + booksCount && i < end) {
      const skip = i - 1
      const take = Math.min(end - i, booksCount - skip)
      const books = await db.book.findMany({
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
        select: { id: true, updatedAt: true },
      })
      for (const b of books) {
        entries.push(`  <url><loc>${xmlEscape(base)}${xmlEscape(viewPath(pseudoStyle, 'book', b.id))}</loc><lastmod>${b.updatedAt.toISOString()}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`)
      }
      i += take
    }
    // 章节段
    if (i < total && i < end) {
      const skip = i - 1 - booksCount
      const take = end - i
      const chapters = await db.chapter.findMany({
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
        select: { id: true, updatedAt: true },
      })
      for (const c of chapters) {
        entries.push(`  <url><loc>${xmlEscape(base)}${xmlEscape(viewPath(pseudoStyle, 'read', c.id))}</loc><lastmod>${c.updatedAt.toISOString()}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`)
      }
    }
    return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>`)
  })
}

/** 单文件 urlset(首页 + 书籍 + 章节; 上限 CAP, 超限场景由调用方走分页) */
function buildUrlset(
  base: string,
  style: string,
  books: { id: string; updatedAt: Date }[],
  chapters: { id: string; updatedAt: Date }[],
): string {
  const entries: string[] = []
  entries.push(`  <url><loc>${xmlEscape(base)}/?view=home</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`)
  for (const b of books) {
    entries.push(`  <url><loc>${xmlEscape(base)}${xmlEscape(viewPath(style, 'book', b.id))}</loc><lastmod>${b.updatedAt.toISOString()}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`)
  }
  for (const c of chapters) {
    entries.push(`  <url><loc>${xmlEscape(base)}${xmlEscape(viewPath(style, 'read', c.id))}</loc><lastmod>${c.updatedAt.toISOString()}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`)
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>`
}
