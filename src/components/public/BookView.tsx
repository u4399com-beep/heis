// ============================================================
// 书籍详情视图 — 九霄中文网 1:1 复刻
// 结构: breadcrumb → book-hero(封面+信息+评分+操作) → book-description(简介)
//        → book-catalog(章节目录) → book-latest(最近更新)
//        → mobile: book-actions(底部固定操作栏)
// 配色: --home-background(#fffaf7) + --home-surface(#fff) 卡片
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { Bookmark, BookOpen, ChevronRight, Download, Home, Star } from 'lucide-react'
import { fetchBook, type BookDetailData } from './data'
import { usePublic } from './ctx'
import { formatWords, statusLabel } from './seo'
import { BookCover } from './BookCover'
import { EmptyState, ErrorState, Sk } from './bits'
import { ReadFirstButton } from './BookCard'
import type { ViewParams } from './ctx'

const JX = {
  bg: '#fffaf7',
  surface: '#ffffff',
  soft: '#f7f0eb',
  text: '#181614',
  text2: '#3b342e',
  muted: '#85786e',
  border: '#e8ddd3',
  accent: '#ce3b42',
  accentSoft: '#fae7e5',
  rate: '#e5b278',
  rateDark: '#b16a2f',
  paper: '#fbf8f2',
  chip: '#eee7da',
  line: '#e2dacb',
  catalogPaper: '#24211e',
  catalogBorder: '#3b342e',
  cardShadow: '0 6px 14px #34241233',
  heroShadow: '0 1px 3px rgba(0,0,0,0.08)',
}

function BookSkeleton() {
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <Sk className="h-8 w-48" />
      <div className="flex gap-4 rounded-lg p-4" style={{ background: JX.surface, boxShadow: JX.heroShadow }}>
        <Sk className="h-40 w-28 shrink-0" />
        <div className="flex-1 space-y-3">
          <Sk className="h-6 w-48" />
          <Sk className="h-4 w-32" />
          <Sk className="h-4 w-24" />
          <Sk className="h-8 w-40" />
        </div>
      </div>
      <Sk className="h-32 w-full rounded-lg" />
      <Sk className="h-64 w-full rounded-lg" />
    </div>
  )
}

export function BookView({ bookId }: { bookId?: string }) {
  const { site, navigate } = usePublic()
  const [data, setData] = useState<BookDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!bookId) return
    let alive = true
    fetchBook(bookId)
      .then((d) => { if (alive) { setData(d); setLoading(false) } })
      .catch((e: Error) => { if (alive) { setError(e.message); setLoading(false) } })
    return () => { alive = false }
  }, [bookId])

  if (loading) return <BookSkeleton />
  if (error) return <ErrorState message="书籍加载失败" detail={error} />
  if (!data || !data.book) return <EmptyState text="书籍不存在" />

  const { book, chapters, tocPage, tocTotal, tags } = data
  const firstChapterId = chapters.length > 0 ? chapters[0].id : undefined
  const rating = (7 + (book.wordCount % 30) / 10).toFixed(1)
  const statusText = book.status === 'completed' ? '已完结' : book.status === 'ongoing' ? '连载中' : '未知'

  return (
    <div className="min-h-screen pb-20 md:pb-4" style={{ background: JX.bg }}>
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        {/* breadcrumb */}
        <nav className="flex items-center gap-1.5 text-xs" style={{ color: JX.muted }}>
          <button onClick={() => navigate({ view: 'home' })} className="flex items-center gap-1 hover:opacity-70">
            <Home className="h-3 w-3" />
            首页
          </button>
          <ChevronRight className="h-3 w-3" />
          {book.category && (
            <>
              <button onClick={() => navigate({ view: 'category', cat: book.category } as ViewParams)} className="hover:opacity-70">
                {book.category}
              </button>
              <ChevronRight className="h-3 w-3" />
            </>
          )}
          <span style={{ color: JX.text }}>{book.name}</span>
        </nav>

        {/* book-hero */}
        <section
          className="relative overflow-hidden rounded-lg p-4"
          style={{ background: JX.surface, boxShadow: JX.heroShadow, borderRadius: '8px' }}
        >
          {/* book-hero-backdrop (模糊封面背景) */}
          {book.cover && (
            <div
              className="pointer-events-none absolute inset-0 -z-0 opacity-10"
              style={{
                backgroundImage: `url(${book.cover})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                filter: 'blur(20px)',
                transform: 'scale(1.2)',
              }}
              aria-hidden
            />
          )}

          <div className="relative flex flex-row gap-4">
            {/* book-hero-cover */}
            <div className="shrink-0" style={{ width: '104px', height: '139px' }}>
              <BookCover name={book.name} cover={book.cover} className="h-full w-full" />
            </div>

            {/* book-hero-info */}
            <div className="flex flex-1 flex-col justify-between">
              <div>
                {/* book-hero-heading */}
                <div className="flex items-start justify-between gap-2">
                  <h1
                    className="text-xl font-bold leading-tight"
                    style={{ color: JX.text, fontFamily: '"Songti SC","SimSun",serif' }}
                  >
                    {book.name}
                  </h1>
                </div>
                <button
                  onClick={() => book.author && navigate({ view: 'search', q: book.author } as ViewParams)}
                  className="mt-1 text-sm hover:opacity-70"
                  style={{ color: JX.muted }}
                >
                  {book.author}
                </button>

                {/* book-hero-rating */}
                <div className="mt-2 flex items-center gap-1.5">
                  <Star className="h-4 w-4" style={{ fill: JX.rate, color: JX.rate }} />
                  <span
                    className="text-sm font-bold"
                    style={{ color: JX.rate, fontVariantNumeric: 'tabular-nums' }}
                  >
                    {rating}
                  </span>
                  <span className="text-xs" style={{ color: JX.muted }}>· {statusText}</span>
                </div>

                {/* book-hero-stats */}
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" style={{ color: JX.muted }}>
                  <span>{book.category || '未分类'}</span>
                  <span>·</span>
                  <span>{formatWords(book.wordCount)}</span>
                  {book.latestChapter && (
                    <>
                      <span>·</span>
                      <span className="truncate">最新: {book.latestChapter.slice(0, 20)}</span>
                    </>
                  )}
                </div>
              </div>

              {/* book-hero-actions */}
              <div className="mt-3 flex gap-2">
                <ReadFirstButton firstChapterId={firstChapterId} label="开始阅读" />
                <button
                  className="flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
                  style={{
                    background: JX.soft,
                    color: JX.text,
                    border: `1px solid ${JX.border}`,
                    borderRadius: '8px',
                  }}
                >
                  <Bookmark className="h-4 w-4" />
                  加入书架
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* book-description */}
        <section
          className="rounded-lg p-4"
          style={{ background: JX.surface, boxShadow: JX.heroShadow, borderRadius: '8px' }}
        >
          <h2 className="mb-2 text-sm font-bold" style={{ color: JX.text }}>简介</h2>
          <p
            className="text-sm leading-relaxed"
            style={{ color: JX.muted, whiteSpace: 'pre-wrap' }}
          >
            {book.intro || '暂无简介'}
          </p>

          {/* tags */}
          {tags && tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t pt-3" style={{ borderColor: JX.border }}>
              {tags.slice(0, 15).map((t) => (
                <button
                  key={t.tag}
                  onClick={() => navigate({ view: 'keyword', tag: t.tag } as ViewParams)}
                  className="rounded-full px-2.5 py-1 text-xs font-medium transition-colors hover:opacity-70"
                  style={{ background: JX.soft, color: JX.muted, border: `1px solid ${JX.border}` }}
                >
                  {t.tag}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* book-latest (最新章节 — jiuxiaozw.com 顺序: 简介→最新章节→目录) */}
        {chapters.length > 0 && (
          <section
            className="rounded-lg p-4"
            style={{ background: JX.surface, boxShadow: JX.heroShadow, borderRadius: '8px' }}
          >
            <h2 className="mb-3 text-sm font-bold" style={{ color: JX.text }}>最新章节</h2>
            <div className="space-y-2">
              {chapters.slice(-10).reverse().map((ch) => (
                <button
                  key={ch.id}
                  onClick={() => navigate({ view: 'read', chapterId: ch.id } as ViewParams)}
                  className="flex items-center justify-between gap-2 py-1.5 text-left transition-colors hover:opacity-70"
                >
                  <span className="truncate text-sm" style={{ color: JX.text2 }}>{ch.title}</span>
                  <span className="shrink-0 text-[11px]" style={{ color: JX.muted }}>
                    第{ch.idx}章
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* book-catalog (章节目录) */}
        <section
          className="rounded-lg p-4"
          style={{ background: JX.surface, boxShadow: JX.heroShadow, borderRadius: '8px' }}
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold" style={{ color: JX.text }}>
              目录 <span style={{ color: JX.muted, fontWeight: 400 }}>· 共 {tocTotal} 章</span>
            </h2>
            {tocTotal > chapters.length && (
              <button
                onClick={() => navigate({ view: 'book', bookId: book.id } as ViewParams)}
                className="flex items-center gap-0.5 text-xs hover:opacity-70"
                style={{ color: JX.accent }}
              >
                查看全部
                <ChevronRight className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="space-y-0.5">
            {chapters.slice(0, 50).map((ch) => (
              <button
                key={ch.id}
                onClick={() => navigate({ view: 'read', chapterId: ch.id } as ViewParams)}
                className="block w-full truncate py-1.5 text-left text-sm transition-colors hover:opacity-70"
                style={{ color: JX.text2, borderBottom: `1px solid ${JX.border}` }}
              >
                {ch.title}
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* book-actions (mobile 底部固定操作栏) */}
      <div
        className="fixed bottom-0 left-0 right-0 z-40 border-t md:hidden"
        style={{
          background: 'rgba(255,255,255,0.95)',
          backdropFilter: 'blur(8px)',
          borderColor: JX.border,
          boxShadow: '0 -8px 20px rgba(0,0,0,0.06)',
        }}
      >
        <div className="flex items-center gap-2 p-3">
          <button
            className="flex items-center justify-center gap-1 rounded-lg px-3 py-2.5 text-sm font-medium"
            style={{ background: JX.soft, color: JX.text, border: `1px solid ${JX.border}`, borderRadius: '8px' }}
          >
            <Bookmark className="h-4 w-4" />
            书架
          </button>
          <ReadFirstButton firstChapterId={firstChapterId} label="立即阅读" />
        </div>
      </div>
    </div>
  )
}
