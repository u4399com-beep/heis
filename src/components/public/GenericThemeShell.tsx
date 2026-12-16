// ============================================================
// 通用主题壳 — 6 套独立主题模版(墨玉青/绯月/青瓷/暮云/霜白/鎏金)共用的前台布局
// - 视图分发: home → 按 theme.layout 选 HomeGrid/Shelf/Magazine/Minimal/List/Theater;
//   book → BookView(主题变量驱动的详情+多列目录, ?page= 分页); read → ReadView(全屏阅读原型, 无页头页脚);
//   category / search / keyword → 对应主题化视图
// - 页头/页脚完全由 theme.vars 驱动(配色/圆角/标题字体), headerStyle 五种形态:
//   solid 实色 / gradient 渐变色带 / transparent 透明毛玻璃 / split 分体双条 / centered 居中刊头
//   ※ 公共 SiteHeader/SiteFooter 为九霄 1:1 复刻件(硬编码暖纸配色, 不读主题 vars),
//     直接复用会让 6 套主题页头页脚同一副面孔, 故本壳内自带主题化 ThemeHeader/ThemeFooter
//     (结构对齐: 站名 + 搜索 + 导航 + 分类胶囊 / 站点导航 + 热词 + 友链·链轮 + 版权)
// - 首页 SEO: 站点 TDK + WebSite/SearchAction 结构化数据(与九霄壳 HomeContainer 同口径);
//   书籍视图 SEO 胶水: BookView 自身不接管 head, 壳内轻量拉取(目录 1 条)补标题/描述/Book 结构化数据
// ============================================================
'use client'

import { useEffect, useMemo, useState } from 'react'
import type { ComponentType, CSSProperties, FormEvent } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import type { ThemeDef } from '@/lib/crawl/themes'
import { fetchBook, fetchBooks, fetchCategories, fetchFooterLinks, type FooterLinksData } from './data'
import { usePublic, siteParamFor, viewToUrl, type PublicView, type ViewParams } from './ctx'
import { useSiteSEO, withAlpha, siteVars, seoTitle, seoDesc } from './seo'
import { SuggestTagCloud } from './bits'
import type { BookItem, CategoryItem } from './types'
import { BookView } from './BookView'
import { ReadView } from './ReadView'
import { AdSlot } from './AdSlot'
import { CategoryView } from './CategoryView'
import { SearchView } from './SearchView'
import { KeywordView } from './KeywordView'
import { HomeGrid } from './layouts/HomeGrid'
import { HomeShelf } from './layouts/HomeShelf'
import { HomeMagazine } from './layouts/HomeMagazine'
import { HomeMinimal } from './layouts/HomeMinimal'
import { HomeList } from './layouts/HomeList'
import { HomeTheater } from './layouts/HomeTheater'

/* ---------------- 首页: 数据 + SEO + 按 theme.layout 选构图 ---------------- */

interface HomeLayoutProps {
  books: BookItem[]
  loading: boolean
}

/** theme.layout → 首页构图组件(非六种通用构图一律回退 grid) */
const HOME_LAYOUTS: Record<'grid' | 'shelf' | 'magazine' | 'minimal' | 'list' | 'theater', ComponentType<HomeLayoutProps>> = {
  grid: HomeGrid,
  shelf: HomeShelf,
  magazine: HomeMagazine,
  minimal: HomeMinimal,
  list: HomeList,
  theater: HomeTheater,
}

function HomeContainer() {
  const { site, theme, sites } = usePublic()
  const [books, setBooks] = useState<BookItem[]>([])
  const [loading, setLoading] = useState(true)
  // 换站(页头站点切换器)时同步清空上一站数据并回到加载态 —— 渲染期同步(与 CategoryView 同款
  // prevKey 模式), 避免 effect 内同步 setState 触发 react-hooks/set-state-in-effect
  const [prevSite, setPrevSite] = useState(site.id)
  if (prevSite !== site.id) {
    setPrevSite(site.id)
    setBooks([])
    setLoading(true)
  }

  useEffect(() => {
    let alive = true
    fetchBooks({ site: site.id, sort: 'latest', page: 1, size: 96 })
      .then((d) => { if (alive) { setBooks(d.books); setLoading(false) } })
      .catch(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [site.id])

  // 首页 SEO(站点 TDK + WebSite/SearchAction 结构化数据): 与九霄壳 HomeContainer 同口径 ——
  // canonical 与地址栏一致(query 风格 /?view=home&site=..; 伪静态默认站省略 site)
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const style = site.pseudoStatic || 'query'
  const siteParam = siteParamFor(sites, site)
  const homeCanonical = viewToUrl({ view: 'home' }, siteParam, style)
  useSiteSEO({
    // SEO 预设合成(12 套, classic=历史拼法): 与 SSR generateMetadata 同预设同结果
    title: seoTitle(site, 'home', siteVars(site)),
    description: seoDesc(site, 'home', siteVars(site)),
    keywords: site.keywords || '小说,在线阅读',
    canonicalPath: homeCanonical,
    site,
    jsonLd: useMemo(
      () => [
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: site.name,
          url: `${origin}/`,
          description: site.description,
          inLanguage: 'zh-CN',
          potentialAction: {
            '@type': 'SearchAction',
            // 搜索入口地址与站内导航同口径(伪静态 /search/{q}.html; 默认站省略 site)
            target: `${origin}${viewToUrl({ view: 'search', q: '{search_term_string}' }, siteParam, style).replace(encodeURIComponent('{search_term_string}'), '{search_term_string}')}`,
            'query-input': 'required name=search_term_string',
          },
        },
      ],
      // origin 仅客户端可得(挂载后恒定), 不入依赖
      [site.id, site.name, site.description, siteParam, style],
    ),
  })

  const HomeComp = HOME_LAYOUTS[theme.layout as keyof typeof HOME_LAYOUTS] ?? HomeGrid
  return (
    <>
      <AdSlot slot="home_hero" className="py-2" />
      <HomeComp books={books} loading={loading} />
      {/* 信息流插卡位: 书卡列表之后(第 2 屏滚动动线上) */}
      <AdSlot slot="home_feed" className="py-2" />
    </>
  )
}

/* ---------------- 书籍视图 SEO 胶水 ---------------- */

interface BookSeoInfo {
  name: string
  author: string
  intro: string
  keywords: string
}

/** BookView 不接管 head: 轻量拉取(目录仅 1 条)补标题/描述/canonical/Book 结构化数据, 失败静默回退站点级标题 */
function BookSeo({ bookId }: { bookId?: string }) {
  const { site, sites } = usePublic()
  const [info, setInfo] = useState<BookSeoInfo | null>(null)
  const [prevId, setPrevId] = useState(bookId)
  if (prevId !== bookId) {
    setPrevId(bookId)
    setInfo(null)
  }

  useEffect(() => {
    if (!bookId) return
    let alive = true
    fetchBook(bookId, 1, 1)
      .then((d) => {
        if (!alive) return
        setInfo({ name: d.book.name, author: d.book.author, intro: d.book.intro, keywords: d.book.keywords })
      })
      .catch(() => {
        /* SEO 兜底: 失败仅保持站点级标题, 不影响正文渲染 */
      })
    return () => { alive = false }
  }, [bookId])

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const style = site.pseudoStatic || 'query'
  const siteParam = siteParamFor(sites, site)
  const bookPath = bookId ? viewToUrl({ view: 'book', bookId }, siteParam, style) : undefined
  const bookVars = useMemo(
    () => ({
      ...siteVars(site),
      ...(info ? { book: info.name, author: info.author, keywords: info.keywords, intro: info.intro || `${info.name} ${info.author}`.trim() } : {}),
    }),
    [site, info],
  )
  useSiteSEO({
    title: info ? seoTitle(site, 'book', bookVars) : `书籍详情 - ${site.name}`,
    description: info ? seoDesc(site, 'book', bookVars) : `${site.name}书籍详情页`,
    keywords: info ? `${info.name},${info.author},${info.keywords || ''}`.replace(/,+$/, '') : site.keywords,
    canonicalPath: bookPath,
    site,
    jsonLd: info && bookPath
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'Book',
            name: info.name,
            author: { '@type': 'Person', name: info.author },
            description: info.intro,
            inLanguage: 'zh-CN',
            url: `${origin}${bookPath}`,
            isPartOf: { '@type': 'WebSite', name: site.name },
          },
        ]
      : [],
  })
  return null
}

/* ---------------- 主题化页头 ---------------- */

interface ControlTone {
  /** 控件文字 */
  text: string
  /** 图标/占位次要文字 */
  muted: string
  border: string
  /** 控件底色 */
  inputBg: string
}

interface HeaderTone extends ControlTone {
  /** 顶栏底色 */
  bg: string
  /** 分类胶囊底色 */
  chipBg: string
  chipText: string
  /** 导航当前项下划线 */
  underline: string
  /** 毛玻璃(transparent 形态) */
  blur: boolean
}

/** headerStyle → 顶栏色调(渐变带用 primaryText 反色系; 其余贴主题 vars) */
function headerTone(theme: ThemeDef): HeaderTone {
  const v = theme.vars
  switch (v.headerStyle) {
    case 'gradient':
      return {
        // 叠一层 15% 暗色压底: 渐变两端的反色文字(尤其亮色端)也能保持可读对比
        bg: `linear-gradient(rgba(0,0,0,0.15), rgba(0,0,0,0.15)), linear-gradient(120deg, ${v.primary}, ${v.accent})`,
        text: v.primaryText,
        muted: withAlpha(v.primaryText, 0.75),
        border: withAlpha(v.primaryText, 0.3),
        inputBg: withAlpha(v.primaryText, 0.16),
        chipBg: withAlpha(v.primaryText, 0.14),
        chipText: v.primaryText,
        underline: v.primaryText,
        blur: false,
      }
    case 'transparent':
      return {
        bg: withAlpha(v.bg, 0.6),
        text: v.text,
        muted: v.textMuted,
        border: withAlpha(v.border, 0.7),
        inputBg: withAlpha(v.surface, 0.85),
        chipBg: withAlpha(v.surface, 0.85),
        chipText: v.text,
        underline: v.primary,
        blur: true,
      }
    default:
      // solid / split(主条) / centered / pili
      return {
        bg: v.surface,
        text: v.text,
        muted: v.textMuted,
        border: v.border,
        inputBg: v.surfaceAlt,
        chipBg: v.surfaceAlt,
        chipText: v.text,
        underline: v.primary,
        blur: false,
      }
  }
}

function useHeaderCategories() {
  const [cats, setCats] = useState<CategoryItem[]>([])
  const [pending, setPending] = useState(true)
  useEffect(() => {
    let alive = true
    fetchCategories()
      .then((list) => { if (alive) { setCats(list); setPending(false) } })
      .catch(() => { if (alive) { setCats([]); setPending(false) } })
    return () => { alive = false }
  }, [])
  return { cats, pending }
}

/** 站点切换器(站群 >1 站时显示): 切站回首页并同步 ?site= 深链 */
function SiteSwitcher({ tone, radius, dark, className }: { tone: ControlTone; radius: string; dark: boolean; className?: string }) {
  const { site, sites, navigate } = usePublic()
  if (sites.length < 2) return null
  return (
    <label className={`relative inline-flex shrink-0 items-center gap-1.5 ${className || ''}`}>
      <span className="sr-only">切换站点</span>
      <span className="text-[11px] font-medium" style={{ color: tone.muted }} aria-hidden>站点</span>
      <select
        value={site.id}
        onChange={(e) => {
          const id = e.target.value
          if (id && id !== site.id) navigate({ view: 'home', site: id })
        }}
        className="max-w-[9rem] cursor-pointer appearance-none truncate py-2 pl-3 pr-8 text-xs outline-none"
        style={{
          background: tone.inputBg,
          color: tone.text,
          border: `1px solid ${tone.border}`,
          borderRadius: radius,
          colorScheme: dark ? 'dark' : 'light',
        }}
        aria-label="切换站点"
      >
        {sites.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-2.5 h-3.5 w-3.5"
        style={{ color: tone.muted }}
        aria-hidden
      />
    </label>
  )
}

const NAV_ITEMS: { label: string; view: PublicView }[] = [
  { label: '首页', view: 'home' },
  { label: '分类', view: 'category' },
  { label: '搜索', view: 'search' },
]

function ThemeHeader({ current, cat }: { current: PublicView; cat?: string }) {
  const { site, theme, navigate } = usePublic()
  const { cats, pending } = useHeaderCategories()
  const [q, setQ] = useState('')
  const v = theme.vars
  const tone = headerTone(theme)
  const gradient = v.headerStyle === 'gradient'
  const centered = v.headerStyle === 'centered'
  const split = v.headerStyle === 'split'

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    const w = q.trim()
    if (w) navigate({ view: 'search', q: w })
  }

  /* --- 可复用片段 --- */
  const brand = (
    <button
      type="button"
      onClick={() => navigate({ view: 'home' })}
      className="flex shrink-0 items-center gap-2.5"
      aria-label={`${site.name} 首页`}
    >
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center text-base font-black"
        style={{
          background: gradient ? v.primaryText : `linear-gradient(135deg, ${v.primary}, ${v.accent})`,
          color: gradient ? v.primary : v.primaryText,
          borderRadius: v.radius,
          fontFamily: v.titleFont,
        }}
        aria-hidden
      >
        {site.name.slice(0, 1)}
      </span>
      <span
        className="max-w-[10rem] truncate text-lg font-bold tracking-wide sm:max-w-[14rem]"
        style={{ color: tone.text, fontFamily: v.titleFont }}
      >
        {site.name}
      </span>
    </button>
  )

  const nav = (
    <nav className="flex items-center gap-1" aria-label="主导航">
      {NAV_ITEMS.map((item) => {
        const active = current === item.view
        return (
          <button
            key={item.view}
            type="button"
            onClick={() => navigate({ view: item.view })}
            className="px-2.5 py-1.5 text-sm transition-opacity hover:opacity-75"
            style={{
              color: active ? tone.text : tone.muted,
              fontWeight: active ? 700 : 500,
              boxShadow: active ? `inset 0 -2px 0 ${tone.underline}` : undefined,
            }}
            aria-current={active ? 'page' : undefined}
          >
            {item.label}
          </button>
        )
      })}
    </nav>
  )

  const searchForm = (
    <form onSubmit={onSearch} role="search" className={`relative ${centered ? 'w-full sm:w-auto' : 'hidden w-full max-w-[13rem] sm:block'}`}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
        style={{ color: tone.muted }}
        aria-hidden
      />
      <input
        type="text"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="搜索书名 / 作者"
        aria-label="搜索书名或作者"
        className="w-full py-2 pl-9 pr-3 text-sm outline-none placeholder:text-current placeholder:opacity-70"
        style={{
          background: tone.inputBg,
          border: `1px solid ${tone.border}`,
          borderRadius: v.radius,
          color: tone.text,
        }}
      />
    </form>
  )

  const mobileSearchBtn = (
    <button
      type="button"
      onClick={() => navigate({ view: 'search' })}
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center transition-opacity hover:opacity-75 sm:hidden"
      style={{ color: tone.text, background: tone.inputBg, border: `1px solid ${tone.border}`, borderRadius: v.radius }}
      aria-label="搜索"
    >
      <Search className="h-4 w-4" aria-hidden />
    </button>
  )

  const chipStyle = (active: boolean): CSSProperties => ({
    background: active ? (gradient ? v.primaryText : v.primary) : tone.chipBg,
    color: active ? (gradient ? v.primary : v.primaryText) : tone.chipText,
    border: `1px solid ${active ? 'transparent' : tone.border}`,
    borderRadius: v.radius,
  })

  const chips = (
    <div
      className={`admin-scroll flex gap-1.5 overflow-x-auto pb-2.5 pt-1 ${centered ? 'md:flex-wrap md:justify-center' : ''}`}
      style={{ scrollbarWidth: 'thin' }}
      role="navigation"
      aria-label="分类导航"
    >
      <button
        type="button"
        onClick={() => navigate({ view: 'home' })}
        className="shrink-0 px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-75"
        style={chipStyle(current === 'home')}
      >
        全部
      </button>
      {pending
        ? Array.from({ length: 6 }).map((_, i) => (
            <span key={i} className="h-7 w-14 shrink-0 animate-pulse" style={{ background: tone.chipBg, borderRadius: v.radius }} aria-hidden />
          ))
        : cats.slice(0, 12).map((c) => {
            const active = current === 'category' && !!c.id && c.id === cat
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => navigate({ view: 'category', cat: c.id })}
                className="shrink-0 px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-75"
                style={chipStyle(active)}
                aria-current={active ? 'page' : undefined}
              >
                {c.name}
                {c._count?.books ? <span className="ml-1 opacity-70">{c._count.books}</span> : null}
              </button>
            )
          })}
    </div>
  )

  return (
    <header
      className="sticky top-0 z-50"
      style={{
        background: tone.bg,
        backdropFilter: tone.blur ? 'blur(10px)' : undefined,
        WebkitBackdropFilter: tone.blur ? 'blur(10px)' : undefined,
        borderBottom: `1px solid ${tone.border}`,
      }}
    >
      {/* split 分体: 顶部细色带(主色底 + 反色文字)放站点切换器 */}
      {split && (
        <div className="text-xs" style={{ background: v.primary, color: v.primaryText }}>
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-1.5 sm:px-6">
            <span className="truncate tracking-wide">精品小说 · 每日更新 · 免费在线阅读</span>
            <SiteSwitcher
              tone={{
                text: v.primaryText,
                muted: withAlpha(v.primaryText, 0.7),
                border: withAlpha(v.primaryText, 0.32),
                inputBg: withAlpha(v.primaryText, 0.14),
              }}
              radius={v.radius}
              dark={theme.dark}
            />
          </div>
        </div>
      )}

      {centered ? (
        /* centered 居中刊头: 饰线 + 站名 / 居中导航 / 居中搜索 */
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-3 px-4 pb-1 pt-5 sm:px-6">
          <div className="flex w-full items-center justify-center gap-4">
            <span className="h-px max-w-[120px] flex-1" style={{ background: withAlpha(v.accent, 0.6) }} aria-hidden />
            {brand}
            <span className="h-px max-w-[120px] flex-1" style={{ background: withAlpha(v.accent, 0.6) }} aria-hidden />
          </div>
          {nav}
          <div className="flex w-full items-center justify-center gap-2 sm:w-auto">
            {searchForm}
            <SiteSwitcher tone={tone} radius={v.radius} dark={theme.dark} className="hidden sm:inline-flex" />
          </div>
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          {brand}
          <div className="ml-4 hidden md:block">{nav}</div>
          <div className="ml-auto flex items-center gap-2">
            {searchForm}
            {mobileSearchBtn}
            {!split && <SiteSwitcher tone={tone} radius={v.radius} dark={theme.dark} />}
          </div>
        </div>
      )}

      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">{chips}</div>
    </header>
  )
}

/* ---------------- 主题化页脚 ---------------- */

const FOOTER_NAV: { label: string; view: PublicView }[] = [
  { label: '首页', view: 'home' },
  { label: '分类', view: 'category' },
  { label: '搜索', view: 'search' },
]

function ThemeFooter() {
  const { site, theme, navigate } = usePublic()
  const v = theme.vars
  const year = new Date().getFullYear()
  const [links, setLinks] = useState<FooterLinksData | null>(null)
  // 换站同步清空上一站友链(渲染期同步), 避免短暂展示旧站链接
  const [prevSite, setPrevSite] = useState(site.id)
  if (prevSite !== site.id) {
    setPrevSite(site.id)
    setLinks(null)
  }

  useEffect(() => {
    let alive = true
    fetchFooterLinks(false, site.id).then((d) => {
      if (alive) setLinks(d)
    })
    return () => { alive = false }
  }, [site.id])

  return (
    <footer className="border-t" style={{ background: v.surface, borderColor: v.border }}>
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
          <div className="flex items-start gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center text-base font-black"
              style={{
                background: `linear-gradient(135deg, ${v.primary}, ${v.accent})`,
                color: v.primaryText,
                borderRadius: v.radius,
                fontFamily: v.titleFont,
              }}
              aria-hidden
            >
              {site.name.slice(0, 1)}
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold" style={{ color: v.text, fontFamily: v.titleFont }}>{site.name}</h2>
              <p className="mt-1 max-w-md text-sm leading-relaxed" style={{ color: v.textMuted }}>
                {site.description || '您的免费在线小说图书馆'}
              </p>
            </div>
          </div>
          <nav className="flex flex-wrap content-start gap-x-6 gap-y-2" aria-label="页脚导航">
            {FOOTER_NAV.map((item) => (
              <button
                key={item.view}
                type="button"
                onClick={() => navigate({ view: item.view })}
                className="text-sm font-medium transition-opacity hover:opacity-70"
                style={{ color: v.primary }}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        {/* 热门搜索词 */}
        <div className="mt-6 border-t pt-5" style={{ borderColor: v.border }}>
          <SuggestTagCloud count={10} refresh />
        </div>

        {/* 友情链接 */}
        {links && links.friend.length > 0 && (
          <div className="mt-5 border-t pt-4" style={{ borderColor: v.border }}>
            <p className="mb-2 text-xs font-medium" style={{ color: v.textMuted }}>友情链接</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {links.friend.map((link) => (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs transition-opacity hover:opacity-70"
                  style={{ color: v.textMuted }}
                >
                  {link.name}
                </a>
              ))}
            </div>
          </div>
        )}

        {/* 链轮(站点开启参与且有数据时渲染) */}
        {links && links.wheelEnabled && links.wheel.length > 0 && (
          <div className="mt-4 border-t pt-4" style={{ borderColor: v.border }}>
            <p className="mb-2 text-xs font-medium" style={{ color: v.textMuted }}>推荐站点</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {links.wheel.map((link, i) => (
                <a
                  key={`${link.url}-${i}`}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs transition-opacity hover:opacity-70"
                  style={{ color: v.textMuted }}
                >
                  {link.text}
                </a>
              ))}
            </div>
          </div>
        )}

        <div className="mt-6 border-t pt-4 text-center" style={{ borderColor: v.border }}>
          <p className="text-xs" style={{ color: v.textMuted }} suppressHydrationWarning>
            © {year} {site.name} · {site.domain}
          </p>
          <p className="mt-1 text-[11px]" style={{ color: v.textMuted }}>
            本站所有内容均来自互联网，仅供学习交流，如有侵权请联系删除
          </p>
        </div>
      </div>
    </footer>
  )
}

/* ---------------- 壳: 视图分发 ---------------- */

export function GenericThemeShell({ view }: { view: ViewParams }) {
  const { theme } = usePublic()
  const v = theme.vars
  // 阅读页: 阅读原型各自全屏接管(含 fixed 沉浸/分页画布与浮层工具条), 不挂页头页脚
  const isRead = view.view === 'read'

  return (
    <div
      className="flex min-h-screen flex-col transition-colors duration-300"
      style={{
        background: v.bg,
        color: v.text,
        fontFamily: v.fontFamily,
        colorScheme: theme.dark ? 'dark' : 'light',
      }}
      data-theme={theme.id}
    >
      {!isRead && <ThemeHeader current={view.view} cat={view.cat} />}
      <main className="flex-1" data-theme-view={view.view}>
        {view.view === 'home' && (
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
            <HomeContainer />
          </div>
        )}
        {view.view === 'book' && (
          <>
            <BookSeo bookId={view.bookId} />
            <BookView bookId={view.bookId} page={view.page || 1} />
          </>
        )}
        {view.view === 'read' && <ReadView chapterId={view.chapterId} />}
        {view.view === 'category' && <CategoryView cat={view.cat} page={view.page || 1} />}
        {view.view === 'search' && <SearchView q={view.q} />}
        {view.view === 'keyword' && <KeywordView tag={view.tag} />}
      </main>
      {!isRead && <ThemeFooter />}
    </div>
  )
}
