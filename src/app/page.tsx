// ============================================================
// 小说管理系统 — 主入口 (唯一路由, server component)
// 通过查询串在 后台管理 / 前台站群站点 之间切换:
//   /                → 后台管理
//   /?view=home|book|read|search|keyword|category → 前台站点 (SSR metadata)
//   /?admin=1        → 强制后台 (无 view 时也走后台)
// 站群: /?view=...&site=<siteId> 指定站点(或按域名自动匹配)
// 服务端 generateMetadata 读 DB 给爬虫产 title/description/canonical/OG
// ============================================================
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { db } from '@/lib/db'
import { pseudoPathOf, PSEUDO_DEFAULT_ID, type PseudoViewKey } from '@/lib/pseudo-styles'
import AdminApp from '@/components/admin/AdminApp'
import PublicSite from '@/components/public/PublicSite'

const VIEW_LIST = ['home', 'book', 'read', 'search', 'keyword', 'category'] as const
type PublicView = (typeof VIEW_LIST)[number]

interface ParsedView {
  isSite: boolean
  view?: PublicView
  site?: string
  bookId?: string
  chapterId?: string
  q?: string
  tag?: string
  cat?: string
  page: number
  theme?: string
}

/** 解码 rewrite 捕获的参数: 伪静态路径参数(/category/玄幻.html)经 Next rewrite 透传时
 *  保留 percent-encoding(%E7%8E%84%E5%B9%BB), 查询串风格则已由 Next 解码一次; 对已解码
 *  中文做 decodeURIComponent 为无操作, 非法编码(如用户输入的裸 %)抛错则原样保留 */
function safeDecode(v: string | undefined): string | undefined {
  if (!v || !/%[0-9A-Fa-f]{2}/.test(v)) return v
  try { return decodeURIComponent(v) } catch { return v }
}

function parseView(sp: Record<string, string | undefined>): ParsedView {
  const rawView = sp.view
  const forceAdmin = sp.admin === '1'
  const view: PublicView | undefined =
    rawView && (VIEW_LIST as readonly string[]).includes(rawView) ? (rawView as PublicView) : undefined
  const isSite = !!view && !forceAdmin
  const pageN = Number(sp.page) || 1
  return {
    isSite,
    view,
    site: sp.site,
    bookId: safeDecode(sp.id),
    chapterId: safeDecode(sp.chapter),
    q: safeDecode(sp.q),
    tag: safeDecode(sp.tag),
    cat: safeDecode(sp.cat),
    page: pageN > 0 ? pageN : 1,
    theme: sp.theme,
  }
}

/** 兜底元数据 (admin 模式 / 无站点) */
const FALLBACK_METADATA: Metadata = {
  title: '小说在线阅读',
  description: '精品小说在线阅读, 支持站群主题、检索与 TXT 下载。',
}

/** 把相对封面路径转绝对 URL; 仅 http(s) 直接返回, 否则拼 origin */
function absoluteCover(cover: string | null | undefined, origin: string): string | null {
  if (!cover) return null
  const c = cover.trim()
  if (!c) return null
  if (/^https?:\/\//i.test(c)) return c
  if (c.startsWith('covers/')) return `${origin}/api/public/cover?file=${encodeURIComponent(c.replace(/^covers\//, ''))}`
  if (c.startsWith('/')) return `${origin}${c}`
  return null
}

/**
 * canonical 路径: 按站点伪静态风格生成(与地址栏/站内导航一致, 搜索引擎收录的即
 * 用户可见 URL)。非 query 风格 → 该风格的视图路径 + site/page 查询串; query 风格
 * 或缺参回退 → 原生查询串(canonSp 由调用方组装)
 */
function canonicalPathOf(
  parsed: ParsedView,
  style: string,
): { path: string; extra: URLSearchParams } {
  const extra = new URLSearchParams()
  if (parsed.site) extra.set('site', parsed.site)
  if (parsed.page && parsed.page > 1) extra.set('page', String(parsed.page))
  if (style === PSEUDO_DEFAULT_ID || !parsed.view) return { path: '', extra }
  // 首页不设伪静态路径: 应用约定 / 为后台入口(page.tsx 路由), 前台首页统一 /?view=home
  if (parsed.view === 'home') return { path: '', extra }
  const pv: PseudoViewKey = parsed.view === 'keyword' ? 'tag' : parsed.view
  const value = pv === 'book' ? parsed.bookId : pv === 'read' ? parsed.chapterId : pv === 'category' ? parsed.cat : pv === 'tag' ? parsed.tag : parsed.q
  // php 风格模板无路径参数 → 主参数进查询串
  const path = pseudoPathOf(style, pv, value)
  if (!path) return { path: '', extra }
  return { path, extra }
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}): Promise<Metadata> {
  const sp = await searchParams
  const parsed = parseView(sp)

  // admin 模式 / 无 view → 兜底元数据 (admin 不需要 SEO)
  if (!parsed.isSite || !parsed.view) {
    return FALLBACK_METADATA
  }

  // 取 host header 决定当前访问的站群站点 (sandbox 通常是 localhost:3000)
  let hostHeader = ''
  let origin = ''
  try {
    const hdrs = await headers()
    hostHeader = hdrs.get('host') || ''
    const proto = hdrs.get('x-forwarded-proto') || (hostHeader.startsWith('localhost') ? 'http' : 'https')
    origin = hostHeader ? `${proto}://${hostHeader}` : ''
  } catch {
    /* headers() 在某些边缘环境不可用 → 静默降级 */
  }

  // 站点解析: 显式 ?site= → 域名匹配 → 默认站 → 任意启用站
  let site: { id: string; name: string; title: string; description: string; keywords: string; domain: string; pseudoStatic?: string } | null = null
  try {
    if (parsed.site) {
      const explicit = await db.site.findUnique({ where: { id: parsed.site } })
      if (explicit && explicit.status) site = explicit
    }
    if (!site && hostHeader) {
      site = await db.site.findFirst({ where: { domain: hostHeader, status: true } })
    }
    if (!site) {
      site = await db.site.findFirst({ where: { isDefault: true, status: true } })
    }
    if (!site) {
      site = await db.site.findFirst({ where: { status: true } })
    }
  } catch {
    /* DB 不可用 → 静默降级到 fallback */
  }

  const siteTitle = site?.title || site?.name || '小说在线阅读'
  const siteDesc = site?.description || '精品小说在线阅读, 支持站群主题、检索与 TXT 下载。'
  const siteKeywords = site?.keywords || ''

  let title = siteTitle
  let description = siteDesc
  let cover: string | null = null
  // 用于 OG 图: read 视图 URL 不含 ?id=bookId, 需从 chapter 反查 bookId
  let ogBookId: string | undefined = parsed.view === 'book' ? parsed.bookId : undefined

  try {
    if (parsed.view === 'book' && parsed.bookId) {
      const book = await db.book.findUnique({ where: { id: parsed.bookId } })
      if (book) {
        title = `${book.name} - ${siteTitle}`
        description =
          (book.intro || `${book.author || ''} ${book.keywords || ''}`.trim() || book.name).slice(0, 200) ||
          `${book.name} ${book.author || ''}`.trim()
        cover = absoluteCover(book.cover, origin)
      }
    } else if (parsed.view === 'read' && parsed.chapterId) {
      const chapter = await db.chapter.findUnique({
        where: { id: parsed.chapterId },
        include: { book: true },
      })
      if (chapter) {
        title = `${chapter.title} - ${chapter.book.name} - ${siteTitle}`
        const plain = (chapter.content || '').replace(/<[^>]+>/g, '').trim()
        description = plain.slice(0, 200) || chapter.title
        cover = absoluteCover(chapter.book.cover, origin)
        // 记录 chapter 的 book id 给 OG 图用(让 read 视图也用 type=book OG 图)
        ogBookId = chapter.book.id
      }
    } else if (parsed.view === 'search' && parsed.q) {
      title = `搜索"${parsed.q}" - ${siteTitle}`
      description = `在 ${siteTitle} 中搜索"${parsed.q}"相关的小说, ${siteDesc}`.slice(0, 200)
    } else if (parsed.view === 'keyword' && parsed.tag) {
      title = `标签:${parsed.tag} - ${siteTitle}`
      description = `"${parsed.tag}"相关小说 - ${siteDesc}`.slice(0, 200)
    } else if (parsed.view === 'category' && parsed.cat) {
      title = `分类:${parsed.cat} - ${siteTitle}`
      description = `${parsed.cat}分类下的小说 - ${siteDesc}`.slice(0, 200)
    }
  } catch {
    /* 单条查询失败 → 用站点级元数据兜底 */
  }

  // canonical: 按站点伪静态风格生成(query 风格=重组当前 view 的查询串, 去掉 admin/theme
  // 等非持久参数; 其余风格=该风格的视图路径, site/page 仍走查询串)
  let canonicalPath = ''
  const style = site?.pseudoStatic || PSEUDO_DEFAULT_ID
  const cp = canonicalPathOf(parsed, style)
  if (cp.path) {
    const qs = cp.extra.toString()
    canonicalPath = qs ? `${cp.path}?${qs}` : cp.path
  } else {
    // query 风格/缺参回退: 重组查询串, 参数顺序与历史一致(view→id→chapter→q→tag→cat→site→page,
    // 搜索引擎按字符串比对 canonical, 改序会被视为不同 URL)
    const canonSp = new URLSearchParams()
    if (parsed.view) canonSp.set('view', parsed.view)
    if (parsed.bookId) canonSp.set('id', parsed.bookId)
    if (parsed.chapterId) canonSp.set('chapter', parsed.chapterId)
    if (parsed.q) canonSp.set('q', parsed.q)
    if (parsed.tag) canonSp.set('tag', parsed.tag)
    if (parsed.cat) canonSp.set('cat', parsed.cat)
    if (parsed.site) canonSp.set('site', parsed.site)
    if (parsed.page && parsed.page > 1) canonSp.set('page', String(parsed.page))
    canonicalPath = `/?${canonSp.toString()}`
  }
  const canonical = origin ? `${origin}${canonicalPath}` : canonicalPath

  const og: Metadata['openGraph'] = {
    title,
    description,
    type: 'website',
    siteName: siteTitle,
  }
  // 动态 OG 图: 优先 /api/public/og 路由(支持中文字体 + 主题色品牌化预览)
  // - book/read 视图: type=book&id=<bookId>(read 视图用 chapter 反查得到的 ogBookId)
  // - home/search/keyword/category 视图: type=home
  // 兜底: 若有 book cover 也作 images[1] 备用(OG 路由不可达时社交平台可回退)
  const ogImages: { url: string; alt?: string }[] = []
  if (origin) {
    if (ogBookId) {
      ogImages.push({ url: `${origin}/api/public/og?type=book&id=${encodeURIComponent(ogBookId)}&site=${encodeURIComponent(site?.id || '')}`, alt: title })
    } else if (site) {
      ogImages.push({ url: `${origin}/api/public/og?type=home&site=${encodeURIComponent(site.id)}`, alt: title })
    }
  }
  if (cover) ogImages.push({ url: cover, alt: title })
  if (ogImages.length > 0) og.images = ogImages

  // twitter: summary_large_image 卡片让社交平台展示与 OG 一致的大图预览
  const twitter: Metadata['twitter'] = {
    card: 'summary_large_image',
    title,
    description,
    images: ogImages.map((i) => i.url),
  }

  return {
    title,
    description,
    keywords: siteKeywords ? siteKeywords.split(/[,，、;；\s]+/).filter(Boolean) : undefined,
    openGraph: og,
    twitter,
    alternates: { canonical },
    robots: parsed.view === 'search' || parsed.view === 'keyword' ? 'noindex,follow' : 'index,follow',
  }
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const sp = await searchParams
  const parsed = parseView(sp)

  if (parsed.isSite && parsed.view) {
    // 前台站点: 透传 initialView (parseView 同构, 逐字段传, 含 theme 预览覆盖)
    const initialView = {
      view: parsed.view,
      bookId: parsed.bookId,
      chapterId: parsed.chapterId,
      q: parsed.q,
      tag: parsed.tag,
      cat: parsed.cat,
      page: parsed.page,
      site: parsed.site,
      theme: parsed.theme,
    }
    return <PublicSite initialSiteId={parsed.site} initialView={initialView} />
  }

  // 后台管理: 默认入口 (?admin=1 或无 view)
  return <AdminApp />
}
