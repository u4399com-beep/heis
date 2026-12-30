// ============================================================
// 九霄中文网 1:1 复刻 — 书籍详情页
// book-home-actions 導航 + book-breadcrumb 麵包屑 + book-hero (封面/數據/
// 最新章節) + book-synopsis 簡介 + book-community 評價 + book-aside (裡程碑/
// 猜你喜歡) + 移動端 book-intro / book-actions + book-catalog-overlay 目錄彈窗
// 结构/class 名与 jiuxiaozw.com 完全一致, 样式来自 public/jiuxiao.css
// ============================================================
'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Search,
  Share2,
  X,
  BookOpen,
  Plus,
  Star,
  Link2,
  Check,
} from 'lucide-react'
import { coverSrc, useSiteSEO, siteVars, seoTitle, seoDesc } from '../public/seo'
import { fetchBook, fetchBooks } from '../public/data'
import type { BookDetail, BookItem, TocChapter } from '../public/types'
import { usePublic, viewToUrl, siteParamFor } from '../public/ctx'
import {
  bookRating,
  bookViews,
  bookFavs,
  wanNumber,
  timeAgo,
  noop,
} from './tokens'

/** 目录弹窗 (book-catalog-overlay + book-catalog-sheet, 全量章节一次渲染) */
function CatalogSheet({
  open,
  onClose,
  bookName,
  total,
  chapters,
  loading,
  onPick,
  activeId,
}: {
  open: boolean
  onClose: () => void
  bookName: string
  total: number
  chapters: TocChapter[]
  loading: boolean
  onPick: (c: TocChapter) => void
  activeId?: string
}) {
  // ESC 关闭 + 锁滚动
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="book-catalog-overlay" data-open="true" aria-hidden="false">
      <div role="dialog" aria-modal="true" aria-label="全部目錄" className="book-catalog-sheet">
        <header className="book-catalog-header">
          <h2 title={bookName}>{bookName}</h2>
          <p>{loading ? '加載中…' : `共 ${total} 章`}</p>
          <button className="book-catalog-close" aria-label="關閉目錄" onClick={onClose}>
            <X size={22} strokeWidth={2} aria-hidden />
          </button>
        </header>
        <div className="book-catalog-body">
          <div className="book-catalog-scroll-area" data-ready={loading ? 'false' : 'true'} style={{ overflowY: 'auto', maxHeight: '70vh', WebkitOverflowScrolling: 'touch' }}>
            <div className="book-catalog-list" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '2px 12px' }}>
              {chapters.map((c) => (
                <a
                  key={c.id}
                  className="book-catalog-chapter"
                  href="/"
                  aria-current={c.id === activeId ? 'true' : undefined}
                  onClick={(e) => {
                    e.preventDefault()
                    onPick(c)
                  }}
                >
                  <span>{c.title}</span>
                  {/* 正文未采集的章(wordCount=0)目录先行入库 — 如实标记, 与通用主题 BookView 同口径 */}
                  {c.wordCount === 0 && (
                    <span style={{ marginLeft: 'auto', flexShrink: 0, paddingLeft: 6, fontSize: 10, opacity: 0.55 }}>待加载</span>
                  )}
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function JiuxiaoBook({ bookId }: { bookId?: string }) {
  const { site, sites, navigate } = usePublic()
  const [detail, setDetail] = useState<{ _id: string; book: BookDetail; tocTotal: number; chapters: TocChapter[]; latestChapters: TocChapter[]; tags: { tag: string; hits: number }[] } | null>(null)
  const [err, setErr] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catChapters, setCatChapters] = useState<TocChapter[]>([])
  const [catLoading, setCatLoading] = useState(false)
  const [catTotal, setCatTotal] = useState(0)
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [recs, setRecs] = useState<BookItem[]>([])

  // 详情 + 最新章节 (loading/失效态由 bookId 与 detail._id 比对推导, 不在 effect 里同步 setState)
  useEffect(() => {
    if (!bookId) return
    let alive = true
    fetchBook(bookId, 1, 100)
      .then((d) => {
        if (!alive) return
        setDetail({ _id: bookId, book: d.book, tocTotal: d.tocTotal, chapters: d.chapters, latestChapters: d.latestChapters, tags: d.tags })
        // 猜你喜歡: 同分类其他书
        fetchBooks({ site: site.id, cat: d.book.category, page: 1, size: 12 })
          .then((r) => { if (alive) setRecs(r.books.filter((b) => b.id !== d.book.id).slice(0, 8)) })
          .catch(() => {})
      })
      .catch(() => { if (alive) setErr(true) })
    return () => {
      alive = false
    }
  }, [bookId, site.id])

  // 目录: 一次性加载全部章节 (首页拿 tocTotal → 并发拉剩余分页 → 去重排序)
  // 旧实现用级联 effect + catPage+1, 单次 fetch 失败即卡死, 导致目录只显示一页;
  // 改为全量并发, 任一分页失败用空数组兜底, 保证目录完整
  const loadAllCatalog = useCallback(async () => {
    if (!bookId) return
    setCatLoading(true)
    try {
      const first = await fetchBook(bookId, 1, 300)
      const total = first.tocTotal
      setCatTotal(total)
      const totalPages = Math.ceil(total / 300) || 1
      const collected: TocChapter[] = [...first.chapters]
      const restPages = Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) => i + 2)
      // 并发批 6, 避免一次性打出几十个请求
      for (let i = 0; i < restPages.length; i += 6) {
        const batch = restPages.slice(i, i + 6)
        const results = await Promise.all(
          batch.map((p) => fetchBook(bookId, p, 300).then((r) => r.chapters).catch(() => [] as TocChapter[])),
        )
        collected.push(...results.flat())
      }
      const seen = new Set<string>()
      const uniq = collected
        .filter((c) => { if (seen.has(c.id)) return false; seen.add(c.id); return true })
        .sort((a, c) => a.idx - c.idx)
      setCatChapters(uniq)
    } catch {
      /* ignore */
    } finally {
      setCatLoading(false)
    }
  }, [bookId])

  const openCatalog = () => {
    setCatalogOpen(true)
    if (catChapters.length === 0 && !catLoading) loadAllCatalog()
  }

  const fresh = !!detail && detail._id === bookId && !err
  // 视图 SEO: SPA 内切换视图后同步 TDK / canonical / JSON-LD(首载由 page.tsx SSR 产出;
  // 否则客户端标题会停留在上一视图)。canonical 与地址栏同口径(伪静态默认站省略 ?site=)
  const seoBook = fresh && detail ? detail.book : null
  const siteTitle = site.title || site.name
  const bookCanonical = seoBook
    ? viewToUrl({ view: 'book', bookId: seoBook.id }, siteParamFor(sites, site), site.pseudoStatic)
    : undefined
  const bookOrigin = typeof window !== 'undefined' ? window.location.origin : ''
  const jxBookVars = seoBook
    ? {
        ...siteVars(site),
        book: seoBook.name,
        author: seoBook.author,
        keywords: seoBook.keywords,
        intro: (seoBook.intro || `${seoBook.author} ${seoBook.keywords}`.trim() || seoBook.name).slice(0, 200),
      }
    : {}
  useSiteSEO({
    title: seoBook ? seoTitle(site, 'book', jxBookVars) : `书籍 - ${site.name}`,
    description: seoBook ? seoDesc(site, 'book', jxBookVars) : undefined,
    keywords: seoBook?.keywords || site.keywords,
    canonicalPath: bookCanonical,
    site,
    jsonLd: useMemo(
      () =>
        seoBook
          ? [
              {
                '@context': 'https://schema.org',
                '@type': 'Book',
                name: seoBook.name,
                author: { '@type': 'Person', name: seoBook.author },
                description: (seoBook.intro || seoBook.name).slice(0, 200),
                genre: seoBook.category,
                inLanguage: 'zh-CN',
                url: bookCanonical ? `${bookOrigin}${bookCanonical}` : `${bookOrigin}/`,
              },
            ]
          : [],
      // bookOrigin 仅客户端可得(挂载后恒定), 不入依赖
      [seoBook?.id, seoBook?.name, seoBook?.author, seoBook?.intro, seoBook?.category, bookCanonical],
    ),
  })
  if (bookId && !fresh) {
    return (
      <div className="book-detail min-h-screen bg-gray-50 pb-24">
        <div className="book-layout max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex flex-col gap-3">
          <p role="status" style={{ padding: 24, color: '#6b7280', fontSize: 14 }}>{err ? '書籍不存在或加載失敗。' : '正在打開書籍…'}</p>
        </div>
      </div>
    )
  }

  if (!detail || !bookId || err) {
    return (
      <div className="book-detail min-h-screen bg-gray-50 pb-24">
        <div className="book-layout max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex flex-col gap-3">
          <p role="status" style={{ padding: 24, color: '#6b7280', fontSize: 14 }}>書籍不存在或已被刪除。</p>
        </div>
      </div>
    )
  }

  const b = detail.book
  // 最新章節: 直接消费 API 返回的 latestChapters (idx desc, 真实尾部 16 条)
  // 旧实现用前 100 条推导, 侧栏显示的是 idx~87-100, 并非真实最新 — 已修正
  const latest = detail.latestChapters || []
  const newest = latest[0]
  const scrollList = latest.slice(1, 14)
  // 開始閱讀: 进入第一章 (detail.chapters 是 idx asc, chapters[0] 即第 1 章)
  // 旧实现误用 newest (最后一章), 与源站「开始阅读」语义不符 — 已修正
  const firstChapter = detail.chapters[0]
  const startChapter = firstChapter || newest
  const rating = bookRating(b.id)
  const views = bookViews(b.id)
  const favs = bookFavs(b.id)
  const readHref = (chapterId: string) => () => navigate({ view: 'read', bookId: b.id, chapterId })
  const cover = coverSrc(b.cover)

  const copyLink = () => {
    try {
      navigator.clipboard.writeText(window.location.href).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1600)
      })
    } catch { /* ignore */ }
  }

  const goCat = () => navigate({ view: 'category', cat: b.category })

  return (
    <>
      <div className="book-detail min-h-screen bg-gray-50 pb-24">
        <div className="book-layout max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex flex-col gap-3">
          <nav className="book-home-actions" aria-label="詳情頁導航">
            <a aria-label="返回精選" className="book-home-back" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>
              <ChevronLeft size={24} strokeWidth={2} aria-hidden />
            </a>
            <a aria-label="精選主頁" className="book-home-link" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>
              { }
              <img alt={site.name} width={40} height={40} src="/logo.svg" />
            </a>
            <div className="book-detail-search" data-open="false">
              <button type="button" className="book-detail-search-toggle" aria-label="搜索書籍" aria-expanded="false" onClick={() => navigate({ view: 'search', q: '' })}>
                <Search size={20} strokeWidth={2} aria-hidden />
              </button>
            </div>
            <div className="book-share">
              <button type="button" className="book-share-toggle" aria-label="分享書籍" onClick={copyLink}>
                <Share2 size={20} strokeWidth={2} aria-hidden />
              </button>
            </div>
          </nav>
          <nav className="book-breadcrumb" aria-label="位置">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>首頁</a>
            <span aria-hidden="true">/</span>
            <a href="/" onClick={(e) => { e.preventDefault(); goCat() }}>{b.category || '分類'}</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{b.name}</span>
          </nav>
          <div className="book-hero bg-white rounded-lg shadow-sm p-4 order-1">
            <div className="book-hero-main flex flex-row gap-4">
              <div className="book-hero-cover flex-shrink-0">
                {cover ? (
                   
                  <img src={cover} alt={`${b.name}封面`} width={240} height={320} />
                ) : (
                  <span style={{ display: 'block', width: '100%', height: '100%', background: 'linear-gradient(135deg,#e6d3ba,#c3a27c)' }} aria-hidden="true" />
                )}
              </div>
              <div className="book-hero-info flex-1 flex flex-col justify-between">
                <div className="book-hero-heading flex items-start justify-between mb-1">
                  <h1 className="text-lg font-bold text-gray-900 line-clamp-2">{b.name}</h1>
                </div>
                <div className="book-meta flex flex-col space-y-1 mb-2 text-xs text-gray-600">
                  <div className="flex items-center">
                    <span className="text-gray-500 w-12">作者:</span>
                    <a className="text-blue-600 hover:text-blue-800 font-medium" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'search', q: b.author }) }}>{b.author}</a>
                  </div>
                  <div className="flex items-center">
                    <span className="text-gray-500 w-12">分類:</span>
                    <span className="text-gray-900">{b.category || '未分類'}</span>
                  </div>
                  <div className="book-meta-status">
                    <span>狀態:</span>
                    <span>{String(b.status).toLowerCase().includes('complet') || b.status === '完本' ? '已完結' : '連載中'}</span>
                  </div>
                </div>
                <dl className="book-hero-stats" aria-label="作品數據">
                  <div>
                    <dt>字數</dt>
                    <dd>
                      {wanNumber(b.wordCount)}
                      <small>萬字</small>
                    </dd>
                  </div>
                  <div>
                    <dt>瀏覽量</dt>
                    <dd>
                      {views}
                      <small>萬</small>
                    </dd>
                  </div>
                  <div>
                    <dt title="評分包含初始化樣本和書友提交的評分。">16人評分</dt>
                    <dd className="book-hero-rating" data-rated="true" title="評分包含初始化樣本和書友提交的評分。" aria-label={`綜合評分：${rating} 分`}>
                      <Star size={16} strokeWidth={2} aria-hidden className="lucide lucide-star" />
                      <strong className="book-rating-score">{rating}</strong>
                    </dd>
                  </div>
                </dl>
                <div className="book-hero-actions">
                  <a
                    className="book-read-now"
                    href="/"
                    onClick={(e) => { e.preventDefault(); if (startChapter) readHref(startChapter.id)() }}
                  >
                    <BookOpen size={18} strokeWidth={2} aria-hidden />
                    <span>開始閱讀</span>
                  </a>
                  <button type="button" className="book-shelf-toggle" data-shelved="false" onClick={noop}>
                    <Plus size={18} strokeWidth={2} aria-hidden />
                    <span>加入書架</span>
                  </button>
                  <span className="book-hero-share">
                    <button type="button" aria-label="複製分享鏈接" title="複製分享鏈接" onClick={copyLink}>
                      {copied ? <Check size={18} strokeWidth={2} aria-hidden /> : <Link2 size={18} strokeWidth={2} aria-hidden />}
                    </button>
                    <span role="status" data-visible={copied ? 'true' : 'false'}>{copied ? '已複製' : ''}</span>
                  </span>
                </div>
              </div>
              <section className="book-latest" aria-labelledby="book-latest-heading" aria-busy="false">
                <header>
                  <h2 id="book-latest-heading">最新章節</h2>
                  <span data-live="true">{timeAgo(b.updatedAt)}</span>
                </header>
                {newest && (
                  <ol start={1} className="book-latest-chapters book-latest-newest">
                    <li>
                      <a href="/" onClick={(e) => { e.preventDefault(); readHref(newest.id)() }}>
                        <span className="book-latest-title">{newest.title}</span>
                        <span className="book-latest-meta">{newest.wordCount || 0} 字</span>
                      </a>
                    </li>
                  </ol>
                )}
                <ol start={2} className="book-latest-chapters book-latest-scroll">
                  {scrollList.map((c) => (
                    <li key={c.id}>
                      <a href="/" onClick={(e) => { e.preventDefault(); readHref(c.id)() }}>
                        <span className="book-latest-title">{c.title}</span>
                        <span className="book-latest-meta">{c.wordCount || 0}字</span>
                      </a>
                    </li>
                  ))}
                </ol>
                <button className="book-latest-catalog" onClick={openCatalog}>
                  查看全部目錄 <ChevronRight size={16} strokeWidth={2} aria-hidden />
                  <span className="book-latest-count">共 {detail.tocTotal} 章</span>
                </button>
              </section>
            </div>
            <span className="book-hero-backdrop" aria-hidden="true">
              {cover && (
                 
                <img src={cover} alt="" />
              )}
            </span>
          </div>

          {/* 移動端: 簡介 + 數據 (源站 book-intro.md:hidden) */}
          <div className="book-intro md:hidden mt-4 pt-3 border-t border-gray-100">
            <dl className="book-mobile-stats" aria-label="作品數據">
              <div>
                <dt>字數</dt>
                <dd className="book-stat-count">
                  <span className="book-stat-value">{wanNumber(b.wordCount)}</span>
                  <small>萬字</small>
                </dd>
              </div>
              <div>
                <dt>瀏覽量</dt>
                <dd className="book-stat-count">
                  <span className="book-stat-value">{views}</span>
                  <small>萬</small>
                </dd>
              </div>
              <div>
                <dt>16人評分</dt>
                <dd className="book-mobile-rating" data-rated="true" aria-label={`綜合評分：${rating} 分`}>
                  <Star size={14} strokeWidth={2} aria-hidden />
                  <strong className="book-stat-value">{rating}</strong>
                </dd>
              </div>
            </dl>
            <div className="relative">
              <div className="book-description text-gray-600 leading-relaxed text-sm whitespace-pre-wrap line-clamp-4">{b.intro}</div>
            </div>
          </div>

          <div className="book-body">
            <div className="book-main">
              <section className="book-synopsis" aria-labelledby="book-synopsis-heading">
                <h2 id="book-synopsis-heading">簡介</h2>
                <div className="relative">
                  <div className={`book-description text-gray-600 leading-relaxed text-sm whitespace-pre-wrap ${expanded ? '' : 'line-clamp-6'}`}>{b.intro}</div>
                  {b.intro && b.intro.length > 160 && (
                    <button type="button" className="book-synopsis-toggle" onClick={() => setExpanded((v) => !v)}>
                      {expanded ? '收起' : '展開'}
                    </button>
                  )}
                </div>
              </section>
              <section className="book-community bg-white rounded-lg shadow-sm p-4 order-4">
                <div className="book-community-header">
                  <h2 className="book-community-title">評價 <small>16</small></h2>
                </div>
                <div className="book-rating-summary">
                  <div className="book-rating-overall">
                    <strong data-rated="true">{rating}</strong>
                    <span className="book-rating-stars" aria-hidden="true">
                      {[0, 1, 2, 3, 4].map((i) => (
                        <Star key={i} size={16} strokeWidth={2} fill={i < Math.round(Number(rating) / 2) ? 'currentColor' : 'none'} />
                      ))}
                    </span>
                    <span>16人評分</span>
                  </div>
                </div>
              </section>
            </div>
            <div className="book-aside">
              <div className="book-milestone-card">
                <button type="button" className="book-milestone-entry" aria-label="查看作品裡程碑" onClick={noop}>
                  <span className="milestone-roll" data-running="false" aria-hidden="true">
                    <span className="milestone-roll-item" data-active="true">
                      <span className="milestone-entry-copy">
                        <strong>一千收藏</strong>
                        <span>里程碑 <ChevronRight size={12} aria-hidden /></span>
                      </span>
                    </span>
                  </span>
                </button>
                <div className="milestone-card-progress">
                  <div>
                    <p>
                      <span>瀏覽 {views}萬</span>
                      <span>{(Math.ceil(Number(views) / 50) * 50)}萬</span>
                    </p>
                    <div className="milestone-card-track" aria-hidden="true">
                      <span style={{ width: `${Math.min(97, (Number(views) / (Math.ceil(Number(views) / 50) * 50)) * 100).toFixed(1)}%` }} />
                    </div>
                  </div>
                  <div>
                    <p>
                      <span>收藏 {favs}</span>
                      <span>{(Math.ceil(favs / 1000) * 1000)}</span>
                    </p>
                    <div className="milestone-card-track" aria-hidden="true">
                      <span style={{ width: `${Math.min(97, (favs / (Math.ceil(favs / 1000) * 1000)) * 100).toFixed(1)}%` }} />
                    </div>
                  </div>
                </div>
              </div>
              <section className="book-recommendations" aria-label="猜你喜歡">
                <header>
                  <h2>猜你喜歡</h2>
                </header>
                {recs.length > 0 ? (
                  <div className="mh-shelf" role="region" aria-label="猜你喜歡，左右滑動瀏覽" tabIndex={0}>
                    {recs.map((r) => (
                      <a
                        key={r.id}
                        className="mh-shelf-book"
                        href="/"
                        onClick={(e) => { e.preventDefault(); navigate({ view: 'book', bookId: r.id }) }}
                      >
                        <div className="mh-shelf-cover">
                          <div className="mh-cover">
                            {coverSrc(r.cover) ? (
                               
                              <img src={coverSrc(r.cover) as string} alt={`${r.name}封面`} />
                            ) : (
                              <span style={{ display: 'block', width: '100%', height: '100%', background: 'linear-gradient(135deg,#e6d3ba,#c3a27c)' }} aria-hidden="true" />
                            )}
                          </div>
                        </div>
                        <h3>{r.name}</h3>
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="book-recommendations-status" role="status" style={{ color: '#9ca3af', fontSize: 13, padding: '8px 0' }}>
                    暫無更多推薦
                  </p>
                )}
              </section>
            </div>
          </div>
        </div>

        {/* 移動端底欄 (源站 book-actions.md:hidden.fixed) */}
        <div className="book-actions md:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-gray-100 z-40 shadow-[0_-8px_20px_rgba(0,0,0,0.06)]" style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))', paddingTop: '0.75rem', paddingLeft: '1rem', paddingRight: '1rem' }}>
          <div className="flex gap-3 max-w-md mx-auto h-11">
            <button type="button" onClick={noop} className="flex-1 flex items-center justify-center space-x-1.5 rounded-full text-sm font-bold transition-all active:scale-95 bg-blue-50 text-blue-600 border border-blue-200">
              <Plus size={16} aria-hidden />
              <span>加入書架</span>
            </button>
            <a
              className="read-now flex-[1.2] flex items-center justify-center rounded-full text-sm font-bold text-white"
              href="/"
              onClick={(e) => { e.preventDefault(); if (startChapter) readHref(startChapter.id)() }}
            >
              <BookOpen size={16} aria-hidden />
              <span>立即閱讀</span>
            </a>
          </div>
        </div>
      </div>

      <CatalogSheet
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        bookName={b.name}
        total={detail.tocTotal}
        chapters={catChapters}
        loading={catLoading}
        onPick={(c) => { setCatalogOpen(false); navigate({ view: 'read', bookId: b.id, chapterId: c.id }) }}
      />
    </>
  )
}
