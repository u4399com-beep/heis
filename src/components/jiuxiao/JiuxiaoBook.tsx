// ============================================================
// 九霄中文网 1:1 复刻 — 书籍详情页 + 章节目录
// 结构: book-hero(封面+信息) → book-latest(最新章节侧栏) → 简介 → 目录弹窗(多列)
// CSS: 直接使用 jiuxiaozw.com 原始 class + jiuxiao-theme.css
// ============================================================
'use client'

import { useEffect, useState, useRef } from 'react'
import { ChevronRight, Home, Star, X, BookOpen, ListTree } from 'lucide-react'
import { fetchBook, type BookDetailData } from '../public/data'
import { usePublic } from '../public/ctx'
import { formatWords } from '../public/seo'
import { BookCover } from '../public/BookCover'
import { EmptyState, ErrorState } from '../public/bits'
import { ReadFirstButton } from '../public/BookCard'
import type { ViewParams } from '../public/ctx'

function BookSkeleton() {
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="h-8 w-48 animate-pulse rounded" style={{ background: 'var(--home-soft)' }} />
      <div className="flex gap-4 rounded-lg p-4" style={{ background: 'var(--home-surface)', boxShadow: '0 1px 3px rgba(0,0,0,0.08)' }}>
        <div className="h-40 w-28 shrink-0 animate-pulse rounded" style={{ background: 'var(--home-soft)' }} />
        <div className="flex-1 space-y-3"><div className="h-6 w-48 animate-pulse rounded" style={{ background: 'var(--home-soft)' }} /><div className="h-4 w-32 animate-pulse rounded" style={{ background: 'var(--home-soft)' }} /></div>
      </div>
    </div>
  )
}

/** 章节目录弹窗 — jiuxiaozw.com book-catalog-sheet 1:1 复刻 */
function CatalogSheet({ open, onClose, bookName, chapters, total, onNavigate }: {
  open: boolean
  onClose: () => void
  bookName: string
  chapters: { id: string; title: string; idx: number; volume?: string }[]
  total: number
  onNavigate: (chapterId: string) => void
}) {
  if (!open) return null

  return (
    <div className="book-catalog-overlay" data-open="true">
      <div role="dialog" aria-modal="true" aria-label="全部目录" className="book-catalog-sheet">
        {/* 头部: 书名 + 章数 + 关闭 */}
        <header className="book-catalog-header">
          <h2 title={bookName}>{bookName}</h2>
          <p>共 {total} 章</p>
          <button className="book-catalog-close" aria-label="关闭目录" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </header>
        {/* 章节列表 — 多列网格 */}
        <div className="book-catalog-body">
          <div className="book-catalog-scroll-area" data-ready="true">
            <div className="book-catalog-list" style={{ overflowY: 'auto', maxHeight: '100%' }}>
              <div
                className="book-catalog-row"
                style={{
                  gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
                  columnGap: '20px',
                  padding: '0 8px 4px',
                }}
              >
                {chapters.map((ch) => (
                  <button
                    key={ch.id}
                    className="book-catalog-chapter"
                    onClick={() => onNavigate(ch.id)}
                  >
                    <span>{ch.title}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function JiuxiaoBook({ bookId }: { bookId?: string }) {
  const { navigate } = usePublic()
  const [data, setData] = useState<BookDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [catalogOpen, setCatalogOpen] = useState(false)

  useEffect(() => {
    if (!bookId) return
    let alive = true
    fetchBook(bookId)
      .then((d) => { if (alive) { setData(d); setLoading(false); setCatalogOpen(false) } })
      .catch((e: Error) => { if (alive) { setError(e.message); setLoading(false) } })
    return () => { alive = false }
  }, [bookId])

  // ESC 关闭目录
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCatalogOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (loading) return <BookSkeleton />
  if (error) return <ErrorState message="书籍加载失败" detail={error} />
  if (!data || !data.book) return <EmptyState text="书籍不存在" />

  const { book, chapters, tocTotal, tags } = data
  const firstChapterId = chapters.length > 0 ? chapters[0].id : undefined
  const rating = (7 + (book.wordCount % 30) / 10).toFixed(1)
  const statusText = book.status === 'completed' ? '已完结' : book.status === 'ongoing' ? '连载中' : '未知'
  // 最新章节: 取末尾 13 章(1 newest + 12 scroll), 与 jiuxiaozw.com 一致
  const latestChapters = chapters.slice(-13).reverse()
  const newestChapter = latestChapters[0]
  const scrollChapters = latestChapters.slice(1)

  return (
    <div className="book-detail min-h-screen pb-20 md:pb-4">
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        {/* breadcrumb */}
        <nav className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--home-muted)' }}>
          <button onClick={() => navigate({ view: 'home' })} className="flex items-center gap-1 hover:opacity-70"><Home className="h-3 w-3" />首页</button>
          <ChevronRight className="h-3 w-3" />
          {book.category && (<><button onClick={() => navigate({ view: 'category', cat: book.category } as ViewParams)} className="hover:opacity-70">{book.category}</button><ChevronRight className="h-3 w-3" /></>)}
          <span style={{ color: 'var(--home-text)' }}>{book.name}</span>
        </nav>

        {/* 两栏布局: 左(hero+简介) 右(latest侧栏) — jiuxiaozw.com book-body 结构 */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
          {/* 左栏 */}
          <div className="space-y-4">
            {/* book-hero */}
            <section className="book-hero relative overflow-hidden rounded-lg p-4" style={{ background: 'var(--home-surface)', boxShadow: '0 1px 3px rgba(0,0,0,0.08)' }}>
              {book.cover && <div className="pointer-events-none absolute inset-0 -z-0 opacity-10" style={{ backgroundImage: `url(${book.cover})`, backgroundSize: 'cover', backgroundPosition: 'center', filter: 'blur(20px)', transform: 'scale(1.2)' }} aria-hidden />}
              <div className="book-hero-main relative flex flex-row gap-4">
                <div className="book-hero-cover shrink-0" style={{ width: '104px', height: '139px' }}>
                  <BookCover name={book.name} cover={book.cover} className="h-full w-full" />
                </div>
                <div className="book-hero-info flex flex-1 flex-col justify-between">
                  <div>
                    <h1 className="text-xl font-bold leading-tight" style={{ color: 'var(--home-text)', fontFamily: '"Songti SC","SimSun",serif' }}>{book.name}</h1>
                    <button onClick={() => book.author && navigate({ view: 'search', q: book.author } as ViewParams)} className="mt-1 text-sm hover:opacity-70" style={{ color: 'var(--home-muted)' }}>{book.author}</button>
                    <div className="book-hero-rating mt-2 flex items-center gap-1.5">
                      <Star className="h-4 w-4" style={{ fill: '#e5b278', color: '#e5b278' }} />
                      <span className="text-sm font-bold" style={{ color: '#e5b278' }}>{rating}</span>
                      <span className="text-xs" style={{ color: 'var(--home-muted)' }}>· {statusText}</span>
                    </div>
                    <div className="book-hero-stats mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" style={{ color: 'var(--home-muted)' }}>
                      <span>{book.category || '未分类'}</span><span>·</span><span>{formatWords(book.wordCount)}</span>
                    </div>
                  </div>
                  <div className="book-hero-actions mt-3 flex gap-2">
                    <ReadFirstButton firstChapterId={firstChapterId} label="开始阅读" />
                    <button
                      className="flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium"
                      style={{ background: 'var(--home-soft)', color: 'var(--home-text)', border: '1px solid var(--home-border)' }}
                      onClick={() => setCatalogOpen(true)}
                    >
                      <ListTree className="h-4 w-4" />完整目录
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* 简介 */}
            <section className="book-synopsis rounded-lg p-4" style={{ background: 'var(--home-surface)', boxShadow: '0 1px 3px rgba(0,0,0,0.08)' }}>
              <h2 className="mb-2 text-sm font-bold" style={{ color: 'var(--home-text)' }}>简介</h2>
              <p className="book-description text-sm leading-relaxed" style={{ color: 'var(--home-muted)', whiteSpace: 'pre-wrap' }}>{book.intro || '暂无简介'}</p>
              {tags && tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5 border-t pt-3" style={{ borderColor: 'var(--home-border)' }}>
                  {tags.slice(0, 15).map((t) => (
                    <button key={t.tag} onClick={() => navigate({ view: 'keyword', tag: t.tag } as ViewParams)} className="rounded-full px-2.5 py-1 text-xs font-medium hover:opacity-70" style={{ background: 'var(--home-soft)', color: 'var(--home-muted)', border: `1px solid var(--home-border)` }}>{t.tag}</button>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* 右栏: book-latest — 最新章节侧栏 (jiuxiaozw.com 暗色毛玻璃面板) */}
          <aside className="book-latest" style={{ gridArea: 'auto' }}>
            <header className="flex items-center justify-between gap-3">
              <h2 style={{ fontSize: '15px', fontWeight: 600, lineHeight: '22px' }}>最新章节</h2>
              <span data-live="true" style={{ fontSize: '12px' }}>连载中</span>
            </header>
            {/* 最新 1 章 */}
            {newestChapter && (
              <ol start={1} className="book-latest-chapters book-latest-newest">
                <li>
                  <a onClick={() => navigate({ view: 'read', chapterId: newestChapter.id } as ViewParams)} className="cursor-pointer">
                    <span className="book-latest-title">{newestChapter.title}</span>
                    <span className="book-latest-meta">第{newestChapter.idx}章</span>
                  </a>
                </li>
              </ol>
            )}
            {/* 滚动章节列表 */}
            <ol start={2} className="book-latest-chapters book-latest-scroll">
              {scrollChapters.map((ch) => (
                <li key={ch.id}>
                  <a onClick={() => navigate({ view: 'read', chapterId: ch.id } as ViewParams)} className="cursor-pointer">
                    <span className="book-latest-title">{ch.title}</span>
                    <span className="book-latest-meta">第{ch.idx}章</span>
                  </a>
                </li>
              ))}
            </ol>
            {/* 完整目录按钮 */}
            <button type="button" className="book-latest-catalog" aria-label={`查看完整目录，共${tocTotal}章`} onClick={() => setCatalogOpen(true)}>
              <BookOpen className="h-4 w-4" />
              完整目录 {tocTotal} 章
              <ChevronRight className="h-4 w-4" />
            </button>
          </aside>
        </div>

        {/* 移动端目录入口 */}
        <section className="book-catalog rounded-lg lg:hidden" style={{ background: 'var(--home-surface)', boxShadow: '0 1px 3px rgba(0,0,0,0.08)', order: 3 }}>
          <button className="mobile-catalog flex w-full items-center justify-between p-4 text-left" onClick={() => setCatalogOpen(true)}>
            <div>
              <strong style={{ color: 'var(--home-text)' }}>目录</strong>
              <span className="ml-2 text-xs" style={{ color: 'var(--home-muted)' }}>共 {tocTotal} 章</span>
            </div>
            <ChevronRight className="h-5 w-5" style={{ color: 'var(--home-muted)' }} />
          </button>
        </section>
      </div>

      {/* 章节目录弹窗 — 多列网格 */}
      <CatalogSheet
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        bookName={book.name}
        chapters={chapters}
        total={tocTotal}
        onNavigate={(chId) => { setCatalogOpen(false); navigate({ view: 'read', chapterId: chId } as ViewParams) }}
      />

      {/* 移动端底部操作栏 */}
      <div className="book-actions fixed bottom-0 left-0 right-0 z-40 border-t md:hidden" style={{ background: 'rgba(255,255,255,0.95)', backdropFilter: 'blur(8px)', borderColor: 'var(--home-border)', boxShadow: '0 -8px 20px rgba(0,0,0,0.06)' }}>
        <div className="flex items-center gap-2 p-3">
          <button className="flex items-center gap-1 rounded-lg px-3 py-2.5 text-sm font-medium" style={{ background: 'var(--home-soft)', color: 'var(--home-text)', border: `1px solid var(--home-border)` }} onClick={() => setCatalogOpen(true)}>
            <ListTree className="h-4 w-4" />目录
          </button>
          <ReadFirstButton firstChapterId={firstChapterId} label="立即阅读" />
        </div>
      </div>
    </div>
  )
}
