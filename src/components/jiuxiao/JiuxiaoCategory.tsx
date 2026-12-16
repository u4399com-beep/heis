// ============================================================
// 九霄中文网 1:1 复刻 — 书库列表页 (分类/搜索/标签共用)
// book-list-page > book-list-shell > book-list-header (titlebar + nav)
// + book-list-picks 編輯精選 + book-list-content (summary + book-list
// + book-list-pagination)
// 结构/class 名与 jiuxiaozw.com 完全一致, 样式来自 public/jiuxiao.css
// ============================================================
'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { coverSrc, useSiteSEO, siteVars, seoTitle, seoDesc } from '../public/seo'
import { fetchBooks, fetchCategories } from '../public/data'
import type { BookItem, CategoryItem } from '../public/types'
import { usePublic, viewToUrl, siteParamFor } from '../public/ctx'
import { bookRating, fmtWan, timeAgo, statusTW, firstSent } from './tokens'

const PAGE_SIZE = 24

/** 封面 (列表/精选小图) */
function CoverImg({ book, cls }: { book: BookItem; cls: string }) {
  const src = coverSrc(book.cover)
  if (!src) {
    return <span className={cls} aria-hidden="true" style={{ display: 'block', background: 'linear-gradient(135deg,#e6d3ba,#c3a27c)' }} />
  }
  return (
     
    <img src={src} alt={`${book.name}封面`} className={cls} width={240} height={320} loading="lazy" decoding="async" />
  )
}

export function JiuxiaoCategory({
  cat,
  q,
  page,
}: {
  cat?: string
  q?: string
  page?: number
}) {
  const { site, sites, navigate } = usePublic()
  const [cats, setCats] = useState<CategoryItem[]>([])
  const [data, setData] = useState<{ total: number; books: BookItem[]; key: string } | null>(null)

  const curPage = page || 1
  // 分类名 → 分类ID (books API 的 cat 参数只接受 cuid)
  const catId = useMemo(() => {
    if (!cat) return ''
    if (cats.length === 0) return null // 分类列表未加载完, 等待
    return cats.find((c) => c.name === cat)?.id || ''
  }, [cats, cat])
  // 数据新鲜度 key: cat/q/page 任一变化即视为过期, 由渲染层推导 loading 态
  const dataKey = `${cat || ''}|${q || ''}|${curPage}`
  const fresh = !!data && data.key === dataKey

  useEffect(() => {
    let alive = true
    fetchCategories().then((l) => { if (alive) setCats(l.slice(0, 18)) }).catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (cat && catId === null) return // 等分类列表就绪再查
    let alive = true
    const query: Parameters<typeof fetchBooks>[0] = { page: curPage, size: PAGE_SIZE, sort: 'latest' }
    if (catId) query.cat = catId
    if (q) query.q = q
    fetchBooks(query)
      .then((d) => {
        if (!alive) return
        setData({ total: d.total, books: d.books, key: `${cat || ''}|${q || ''}|${curPage}` })
      })
      .catch(() => { /* 拉取失败保持空态 */ })
    return () => {
      alive = false
    }
  }, [cat, catId, q, curPage])

  // 视图 SEO: 排行/分类(cat)与站内搜索/标签落地(q)两类视图。首载由 page.tsx SSR 产出,
  // 此处保证 SPA 内切换后标题不再停留在上一视图; canonical 与地址栏同口径(伪静态默认站省略 ?site=)。
  // 搜索/标签页对搜索引擎无独立价值 → noindex(与 SSR robots 一致)
  const siteTitle = site.title || site.name
  const catOrigin = typeof window !== 'undefined' ? window.location.origin : ''
  const spParam = siteParamFor(sites, site)
  const pageN = curPage > 1 ? curPage : undefined
  // 单次 hook 调用(不可按 q 条件分支), 各字段按「搜索 / 分类」取值
  const isSearch = !!q
  const label = cat || '全部分类'
  const listCanonical = viewToUrl(
    isSearch ? { view: 'search', q, page: pageN } : { view: 'category', cat, page: pageN },
    spParam,
    site.pseudoStatic,
  )
  const jxSeoVars = isSearch ? { ...siteVars(site), q } : { ...siteVars(site), cat: label }
  useSiteSEO({
    title: isSearch
      ? (q ? seoTitle(site, 'search', jxSeoVars) : `搜索 - ${site.name}`)
      : seoTitle(site, 'category', jxSeoVars),
    description: isSearch
      ? seoDesc(site, 'search', jxSeoVars)
      : seoDesc(site, 'category', jxSeoVars),
    keywords: (isSearch ? `${q},${site.keywords}` : `${label},${label}小说,${site.keywords}`).replace(/,+$/, ''),
    robots: isSearch ? 'noindex,follow' : undefined,
    canonicalPath: listCanonical,
    site,
    jsonLd: isSearch
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'SearchResultsPage',
            name: `搜索 ${q}`,
            url: `${catOrigin}${listCanonical}`,
          },
        ]
      : [
          {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: `${label} - ${siteTitle}`,
            url: `${catOrigin}${listCanonical}`,
            isPartOf: { '@type': 'WebSite', name: site.name },
          },
        ],
  })

  // 編輯精選: 当页评分最高的 8 本
  const picks = useMemo(() => {
    if (!data) return []
    return [...data.books].sort((a, b) => Number(bookRating(b.id)) - Number(bookRating(a.id))).slice(0, 8)
  }, [data])

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const showList = fresh && data
  const goPage = (p: number) => {
    navigate({ view: q ? 'search' : 'category', cat, q, page: p })
  }

  const title = q ? `搜索“${q}”` : cat ? `${cat}小說` : '全部小說'
  const subtitle = q ? '按相關度排序' : '按熱度排序'

  return (
    <div className="book-list-page">
      <div className="book-list-shell">
        <header className="book-list-header">
          <div className="book-list-titlebar">
            <a className="book-list-back" aria-label="返回首頁" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>
              <ArrowLeft size={22} strokeWidth={2} aria-hidden />
            </a>
            <h1 className="book-list-title">
              {title}
              <span>{subtitle}</span>
            </h1>
          </div>
          <nav className="book-list-nav" aria-label="書庫分類">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: '' }) }}>最近更新</a>
            <a href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: '' }) }}>新書</a>
            <a href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: '' }) }}>完本</a>
            {cats.map((c) => (
              <a
                key={c.id}
                href="/"
                aria-current={cat === c.name && !q ? 'page' : undefined}
                onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: c.name }) }}
              >
                {c.name}
              </a>
            ))}
          </nav>
        </header>

        {!q && picks.length >= 4 && (
          <section className="book-list-picks" aria-labelledby="book-list-picks-title">
            <h2 id="book-list-picks-title">編輯精選</h2>
            <ol>
              {picks.map((b) => (
                <li key={b.id}>
                  <a
                    className="book-list-pick"
                    href="/"
                    onClick={(e) => { e.preventDefault(); navigate({ view: 'book', bookId: b.id }) }}
                  >
                    <div className="book-list-pick-cover">
                      <CoverImg book={b} cls="" />
                    </div>
                    <div className="book-list-pick-info">
                      <h3>{b.name}</h3>
                      <p className="book-list-pick-author" data-nosnippet="true">{b.author}</p>
                      <p className="book-list-pick-line">{firstSent(b.intro)}</p>
                    </div>
                  </a>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section className="book-list-content" aria-label={title}>
          {showList && (
            <div className="book-list-summary" data-nosnippet="true">
              <span>共 {data.total} 本</span>
              <span>第 {curPage} / {totalPages} 頁</span>
            </div>
          )}
          <ol className="book-list" aria-label={title}>
            {showList && data.books.map((b) => (
              <li className="book-list-row" key={b.id}>
                <a
                  className="book-list-card"
                  aria-label={`閱讀${b.name}`}
                  href="/"
                  onClick={(e) => { e.preventDefault(); navigate({ view: 'book', bookId: b.id }) }}
                >
                  <div className="book-list-cover">
                    <CoverImg book={b} cls="" />
                  </div>
                  <div className="book-list-info">
                    <h2>{b.name}</h2>
                    <p className="book-list-meta" data-nosnippet="true">
                      <span className="book-list-author">{b.author}</span>
                      <span className="book-list-words">
                        <b>{fmtWan(b.wordCount).replace('萬字', '')}</b>萬字
                      </span>
                      <span className="book-list-status" data-status={statusTW(b.status).key}>
                        {statusTW(b.status).label}
                      </span>
                    </p>
                    <p className="book-list-description">{b.intro}</p>
                    <p className="book-list-latest" data-nosnippet="true">
                      <span className="book-list-latest-label">最新</span>
                      <span className="book-list-latest-name">{b.latestChapter || '暂无章节'}</span>
                      <span className="book-list-latest-time">{timeAgo(b.updatedAt)}</span>
                    </p>
                  </div>
                </a>
              </li>
            ))}
          </ol>
          {!fresh && (
            <p role="status" style={{ padding: 24, textAlign: 'center', color: '#9ca3af', fontSize: 13 }}>
              正在加載…
            </p>
          )}
          {fresh && data.books.length === 0 && (
            <p role="status" style={{ padding: 32, textAlign: 'center', color: '#9ca3af', fontSize: 14 }}>
              沒有找到相關書籍
            </p>
          )}
          {showList && totalPages > 1 && (
            <nav className="book-list-pagination" aria-label="分頁" data-nosnippet="true">
              {curPage > 1 ? (
                <a href="/" onClick={(e) => { e.preventDefault(); goPage(curPage - 1) }}>上一頁</a>
              ) : (
                <span aria-disabled="true">上一頁</span>
              )}
              <ol>
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .filter((p) => p === 1 || p === totalPages || Math.abs(p - curPage) <= 1)
                  .map((p, i, arr) => {
                    const prev = arr[i - 1]
                    const gap = prev && p - prev > 1
                    return (
                      <li key={p}>
                        {gap && <span className="book-list-gap" aria-hidden="true">…</span>}
                        {p === curPage ? (
                          <span aria-current="page">{p}</span>
                        ) : (
                          <a href="/" onClick={(e) => { e.preventDefault(); goPage(p) }}>{p}</a>
                        )}
                      </li>
                    )
                  })}
              </ol>
              {curPage < totalPages ? (
                <a rel="next" href="/" onClick={(e) => { e.preventDefault(); goPage(curPage + 1) }}>下一頁</a>
              ) : (
                <span aria-disabled="true">下一頁</span>
              )}
            </nav>
          )}
        </section>
      </div>
    </div>
  )
}
