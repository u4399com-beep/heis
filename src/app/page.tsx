// ============================================================
// 小说管理系统 — 主入口 (唯一路由, server component)
// 通过查询串在 后台管理 / 前台站群站点 之间切换:
//   /                → 后台管理
//   /?view=home|book|read|search|keyword|category → 前台站点 (SSR metadata)
//   /?admin=1        → 强制后台 (无 view 时也走后台)
// 站群: /?view=...&site=<siteId> 指定站点(或按域名自动匹配)
// 服务端 generateMetadata 读 DB 给爬虫产 title/description/canonical/OG;
// TDK 标题/描述按站点 SEO 预设(12 套, src/lib/seo-presets.ts)合成;
// 前台分支同时服务端渲染 JSON-LD(GEO: AI 爬虫不执行 JS, 结构化数据必须 SSR)
// ============================================================
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { cache } from 'react'
import { db } from '@/lib/db'
import { pseudoPathOf, PSEUDO_DEFAULT_ID, PSEUDO_PARAM_KEY, type PseudoViewKey } from '@/lib/pseudo-styles'
import { composeTitle, composeDescription, type SeoVars } from '@/lib/seo-presets'
import AdminApp from '@/components/admin/AdminApp'
import LoginPanel from '@/components/admin/LoginPanel'
import PublicSite from '@/components/public/PublicSite'
import { authedFromCookies, isDefaultPassword } from '@/lib/auth'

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

/** 参数长度上限(与前台 ctx.parseView/搜索 likeSafe 同口径): 防超长 q/tag/cat 巨串溢出 */
const PARAM_MAX = 100
/** 页码上限: 深链 page 巨数(如 1e21)钳到 99999 */
const PAGE_MAX = 99999

function parseView(sp: Record<string, string | undefined>): ParsedView {
  const rawView = sp.view
  const forceAdmin = sp.admin === '1'
  const view: PublicView | undefined =
    rawView && (VIEW_LIST as readonly string[]).includes(rawView) ? (rawView as PublicView) : undefined
  const isSite = !!view && !forceAdmin
  const pageN = Number(sp.page) || 1
  const clampStr = (v: string | undefined) => (v ? v.slice(0, PARAM_MAX) : v)
  return {
    isSite,
    view,
    site: sp.site,
    bookId: safeDecode(sp.id),
    chapterId: safeDecode(sp.chapter),
    q: clampStr(safeDecode(sp.q)),
    tag: clampStr(safeDecode(sp.tag)),
    cat: clampStr(safeDecode(sp.cat)),
    page: pageN > 0 ? Math.min(PAGE_MAX, pageN) : 1,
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

/** 字数文案(与前台 seo.ts formatWords 同规则, 服务端独立实现避免引 client 模块) */
function fmtWords(n?: number | null): string {
  if (!n || n <= 0) return ''
  if (n >= 100000000) return (n / 100000000).toFixed(2).replace(/\.?0+$/, '') + ' 亿字'
  if (n >= 10000) {
    const w = n / 10000
    return (w >= 100 ? Math.round(w) : Number(w.toFixed(1))) + ' 万字'
  }
  return n + ' 字'
}

/** 完结状态文案(与前台 seo.ts statusLabel 同规则) */
function statusLabel(s?: string | null): string {
  if (s === 'completed') return '已完结'
  if (s === 'ongoing') return '连载中'
  return ''
}

/** 站点解析(生成元数据/JSON-LD 共用): 显式 ?site= → host 域名匹配 → 默认站 → 任意启用站 */
type SeoSiteRow = {
  id: string
  name: string
  domain: string
  title: string
  description: string
  keywords: string
  pseudoStatic: string
  seoPreset: string
}

async function resolveSite(parsedSite: string | undefined, hostHeader: string): Promise<SeoSiteRow | null> {
  try {
    if (parsedSite) {
      const explicit = await db.site.findUnique({ where: { id: parsedSite } })
      if (explicit && explicit.status) return explicit
    }
    if (hostHeader) {
      const byHost = await db.site.findFirst({ where: { domain: hostHeader, status: true } })
      if (byHost) return byHost
    }
    const def = await db.site.findFirst({ where: { isDefault: true, status: true } })
    if (def) return def
    return await db.site.findFirst({ where: { status: true } })
  } catch {
    return null
  }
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

/** 当前请求 origin(host header 推导; 失败返回 '') */
async function originOf(): Promise<string> {
  try {
    const hdrs = await headers()
    const hostHeader = hdrs.get('host') || ''
    const proto = hdrs.get('x-forwarded-proto') || (hostHeader.startsWith('localhost') ? 'http' : 'https')
    return hostHeader ? `${proto}://${hostHeader}` : ''
  } catch {
    return ''
  }
}

// ---------------- 视图主数据查询(metadata + JSON-LD 共用形状) ----------------

interface BookLite {
  id: string
  name: string
  author: string
  intro: string
  cover: string | null
  keywords: string
  status: string
  wordCount: number
  category: string
}

interface ChapterLite {
  id: string
  title: string
  wordCount: number
  /** 未采章节(toc 刚入库尚未抓正文)为 null, 消费方一律 `content || ''` 兜底 */
  content: string | null
  book: BookLite
}

/** Prisma 返回形状: category 为关系对象(null=未分类), 由 toBookLite 收敛为分类名字符串 */
type BookRow = Omit<BookLite, 'category'> & { category: { name: string } | null }

function toBookLite(row: BookRow): BookLite {
  // 未分类 → 空串: JSON-LD genre/面包屑按假值跳过, 不会渲染 "null"/对象
  return { ...row, category: row.category?.name || '' }
}

const bookSelect = {
  id: true, name: true, author: true, intro: true, cover: true,
  keywords: true, status: true, wordCount: true,
  category: { select: { name: true } },
} as const

// React cache: generateMetadata 与页面渲染(JSON-LD)同请求内复用同一次 DB 查询,
// 每个书籍/阅读页省 1~2 次 findUnique; RSC 请求级去重, 不跨请求缓存
export const loadBook = cache(async (bookId?: string): Promise<BookLite | null> => {
  if (!bookId) return null
  try {
    const row = await db.book.findUnique({ where: { id: bookId }, select: bookSelect })
    return row ? toBookLite(row) : null
  } catch {
    return null
  }
})

export const loadChapter = cache(async (chapterId?: string): Promise<ChapterLite | null> => {
  if (!chapterId) return null
  try {
    const row = await db.chapter.findUnique({
      where: { id: chapterId },
      select: {
        id: true, title: true, wordCount: true, content: true,
        book: { select: bookSelect },
      },
    })
    return row ? { ...row, book: toBookLite(row.book) } : null
  } catch {
    return null
  }
})

/** 书籍简介变量: intro → 作者+关键词 → 书名(SSR 历史回退链) */
function bookIntroOf(book: { name: string; author: string; keywords: string; intro: string }): string {
  return (book.intro || `${book.author} ${book.keywords}`.trim() || book.name).slice(0, 200)
}

/** 组装某视图的 SEO 变量(标题/描述共用; 实体缺失的视图由调用方落回 home 模板) */
function seoVarsOf(parsed: ParsedView, siteTitle: string, siteDesc: string, site: SeoSiteRow | null, book: BookLite | null, chapter: ChapterLite | null): SeoVars {
  return {
    site: siteTitle,
    sitename: site?.name || siteTitle,
    sitedesc: siteDesc,
    book: book?.name || chapter?.book.name,
    author: book?.author || chapter?.book.author,
    keywords: book?.keywords || chapter?.book.keywords,
    intro: book ? bookIntroOf(book) : undefined,
    words: fmtWords(book?.wordCount ?? chapter?.book.wordCount),
    status: statusLabel(book?.status ?? chapter?.book.status),
    q: parsed.q,
    tag: parsed.tag,
    cat: parsed.cat,
  }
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

  const site = await resolveSite(parsed.site, hostHeader)

  const siteTitle = site?.title || site?.name || '小说在线阅读'
  const siteDesc = site?.description || '精品小说在线阅读, 支持站群主题、检索与 TXT 下载。'
  const siteKeywords = site?.keywords || ''
  const preset = site?.seoPreset || 'classic'

  // 视图主数据: 书籍/阅读页查实体, 其余视图零查询
  let book: BookLite | null = null
  let chapter: ChapterLite | null = null
  if (parsed.view === 'book') book = await loadBook(parsed.bookId)
  else if (parsed.view === 'read') chapter = await loadChapter(parsed.chapterId)

  // SEO 预设合成 TDK: classic 与历史 SSR 拼法逐字段对齐; 实体缺失落回 home 模板
  const vars = seoVarsOf(parsed, siteTitle, siteDesc, site, book, chapter)
  let title = siteTitle
  let description = siteDesc
  let cover: string | null = null
  // 用于 OG 图: read 视图 URL 不含 ?id=bookId, 需从 chapter 反查 bookId
  let ogBookId: string | undefined = parsed.view === 'book' ? parsed.bookId : undefined

  if (parsed.view === 'book' && book) {
    title = composeTitle(preset, 'book', vars)
    description = composeDescription(preset, 'book', vars)
    cover = absoluteCover(book.cover, origin)
  } else if (parsed.view === 'read' && chapter) {
    title = composeTitle(preset, 'read', { ...vars, chapter: chapter.title, intro: (chapter.content || '').replace(/<[^>]+>/g, '').trim().slice(0, 200) || chapter.title })
    description = composeDescription(preset, 'read', { ...vars, chapter: chapter.title, intro: (chapter.content || '').replace(/<[^>]+>/g, '').trim().slice(0, 200) || chapter.title })
    cover = absoluteCover(chapter.book.cover, origin)
    ogBookId = chapter.book.id
  } else if (parsed.view === 'search' && parsed.q) {
    title = composeTitle(preset, 'search', vars)
    description = composeDescription(preset, 'search', vars)
  } else if (parsed.view === 'keyword' && parsed.tag) {
    title = composeTitle(preset, 'keyword', vars)
    description = composeDescription(preset, 'keyword', vars)
  } else if (parsed.view === 'category' && parsed.cat) {
    title = composeTitle(preset, 'category', vars)
    description = composeDescription(preset, 'category', vars)
  } else {
    // home 视图(及缺参回退): 与前台 HomeContainer 同预设同结果 —— classic=裸站点名(历史一致),
    // 其余预设(如 geo)首页附加定位词, 首页是收录权重最高的页面, SSR 必须与客户端一致
    title = composeTitle(preset, 'home', vars)
    description = composeDescription(preset, 'home', vars)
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

// ---------------- SSR JSON-LD (GEO: AI 引擎不执行 JS, 结构化数据必须服务端渲染) ----------------

/** 伪静态搜索入口(与站内导航/前台 SearchAction 同口径, php 风格参数在查询串);
 *  占位符 {search_term_string} 在路径中必须保持字面量(pseudoFill 会 encode, 需还原) */
function searchTargetOf(origin: string, style: string): string {
  const PH = '{search_term_string}'
  if (style !== PSEUDO_DEFAULT_ID) {
    const base = pseudoPathOf(style, 'search', PH)
    if (base) return `${origin}${base.split(encodeURIComponent(PH)).join(PH)}`
    // php 风格: 模板无路径参数 → 参数在查询串
    const php = pseudoPathOf(style, 'search', 'x')
    if (php) return `${origin}${php}?q=${PH}`
  }
  return `${origin}/?view=search&q=${PH}`
}

/** 组装当前视图的 JSON-LD 数组(WebSite + Book/Article + BreadcrumbList) */
async function buildJsonLd(parsed: ParsedView, origin: string): Promise<Record<string, unknown>[]> {
  const hostHeader = origin.replace(/^[a-z]+:\/\//i, '')
  const site = await resolveSite(parsed.site, hostHeader)
  if (!site) return []
  const siteTitle = site.title || site.name || '小说在线阅读'
  const style = site.pseudoStatic || PSEUDO_DEFAULT_ID
  const ld: Record<string, unknown>[] = []

  // WebSite + SearchAction: 站点身份与站内搜索入口(AI 引擎识别站点结构的关键信号)
  ld.push({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: siteTitle,
    url: `${origin}/?view=home`,
    description: site.description || undefined,
    inLanguage: 'zh-CN',
    potentialAction: {
      '@type': 'SearchAction',
      target: searchTargetOf(origin, style),
      'query-input': 'required name=search_term_string',
    },
  })

  const cp = canonicalPathOf(parsed, style)
  const qs = cp.extra.toString()
  const canonicalUrl = origin + (cp.path ? (qs ? `${cp.path}?${qs}` : cp.path) : `/?view=${parsed.view}`)

  if (parsed.view === 'book' || parsed.view === 'read') {
    const book = parsed.view === 'book' ? await loadBook(parsed.bookId) : null
    const chapter = parsed.view === 'read' ? await loadChapter(parsed.chapterId) : null
    const b = book || chapter?.book
    if (b) {
      // 书籍页 canonical(同视图规则): view=book + bookId, 其余视图参数剥离
      const bookParsed: ParsedView = parsed.view === 'book'
        ? parsed
        : { ...parsed, view: 'book', bookId: b.id, chapterId: undefined, q: undefined, tag: undefined, cat: undefined }
      const bookUrl = `${origin}${canonicalPathOf(bookParsed, style).path || `/?view=book&id=${b.id}`}`
      // Book: 书籍实体(AI 引擎引用书籍信息的结构化来源)
      ld.push({
        '@context': 'https://schema.org',
        '@type': 'Book',
        name: b.name,
        author: { '@type': 'Person', name: b.author || undefined },
        description: b.intro || undefined,
        inLanguage: 'zh-CN',
        url: bookUrl,
        genre: b.category || undefined,
        isPartOf: { '@type': 'WebSite', name: siteTitle },
      })
      if (parsed.view === 'book') {
        // BreadcrumbList: 首页 > 分类 > 书名(层级信号)
        ld.push({
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: '首页', item: `${origin}/?view=home` },
            ...(b.category ? [{ '@type': 'ListItem', position: 2, name: b.category, item: `${origin}/?view=category&cat=${encodeURIComponent(b.category)}` }] : []),
            { '@type': 'ListItem', position: b.category ? 3 : 2, name: b.name, item: bookUrl },
          ],
        })
      }
      if (chapter) {
        // Article: 章节(阅读页)实体, headline+isPartOf Book
        ld.push({
          '@context': 'https://schema.org',
          '@type': 'Article',
          headline: chapter.title,
          name: chapter.title,
          isPartOf: { '@type': 'Book', name: b.name, url: bookUrl },
          author: { '@type': 'Person', name: b.author || undefined },
          inLanguage: 'zh-CN',
          wordCount: chapter.wordCount,
          url: canonicalUrl,
        })
        ld.push({
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: '首页', item: `${origin}/?view=home` },
            { '@type': 'ListItem', position: 2, name: b.name, item: bookUrl },
            { '@type': 'ListItem', position: 3, name: chapter.title, item: canonicalUrl },
          ],
        })
      }
    }
  } else if (parsed.view === 'category' && parsed.cat) {
    ld.push({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: parsed.cat,
      url: canonicalUrl,
      isPartOf: { '@type': 'WebSite', name: siteTitle },
    })
  }

  return ld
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
    // SSR JSON-LD: 直接渲染进 HTML(GEO — GPTBot/PerplexityBot/ClaudeBot 等不执行
    // JS, 前台 useSiteSEO 的运行时注入对它们不可见)
    const origin = await originOf()
    let ldScript = ''
    try {
      const ld = await buildJsonLd(parsed, origin)
      if (ld.length) ldScript = JSON.stringify(ld)
    } catch {
      /* JSON-LD 失败不影响页面渲染 */
    }
    return (
      <>
        {ldScript && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ldScript }} />}
        <PublicSite initialSiteId={parsed.site} initialView={initialView} />
      </>
    )
  }

  // 后台管理: 默认入口 (?admin=1 或无 view)
  // 访问鉴权: 服务端校验会话 cookie(HttpOnly), 未登录渲染登录面板(口令见 LoginPanel);
  // 已登录但仍在默认口令时, 由 AdminApp 顶栏横幅提示修改。DB 异常时放行渲染(后台
  // API 层 withAdmin 会再次逐请求校验, 前端在 401 后自动跳回登录, 不因门禁误伤可用性)
  let authed = true
  let defaultPassword = false
  try {
    authed = await authedFromCookies()
    // 未登录也探测默认口令 → 登录页可提示初始口令(首次使用引导)
    defaultPassword = await isDefaultPassword()
  } catch {
    /* 门禁探测失败不阻断渲染, API 层仍逐请求鉴权 */
  }
  if (!authed) return <LoginPanel isDefault={defaultPassword} />
  return <AdminApp isDefaultPassword={defaultPassword} />
}
