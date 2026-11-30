// ============================================================
// 九霄中文网 1:1 复刻 — 章节阅读页
// reader-entry-content 暖纸容器 + reader-pages-root[data-mode=scroll]
// + reader-frame (status-top 返回栏 / reader-columns 正文 / status-bottom 进度)
// + reader-rail 桌面工具栏 + reader-tools 移动底栏 + book-catalog-overlay 目录
// 结构/class 名与 jiuxiaozw.com 完全一致, 样式来自 public/jiuxiao.css
// ============================================================
'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  BookOpen,
  Bookmark,
  Sun,
  Moon,
  Settings,
  List,
  ArrowLeft,
  ArrowRight,
  X,
  Search,
} from 'lucide-react'
import { fetchChapter, fetchBook } from '../public/data'
import type { TocChapter } from '../public/types'
import { usePublic } from '../public/ctx'
import { useJxTheme } from './JiuxiaoChrome'
import { noop } from './tokens'

/** 正文 HTML → 段落数组 (reader-paragraph + reader-paragraph-text) */
function toParagraphs(html: string): string[] {
  if (!html) return []
  const txt = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
  return txt
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function CatalogSheet({
  open,
  onClose,
  bookName,
  total,
  chapters,
  onLoadMore,
  hasMore,
  onPick,
  activeId,
}: {
  open: boolean
  onClose: () => void
  bookName: string
  total: number
  chapters: TocChapter[]
  onLoadMore: () => void
  hasMore: boolean
  onPick: (c: TocChapter) => void
  activeId?: string
}) {
  const [q, setQ] = useState('')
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
  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase()
    if (!kw) return chapters
    return chapters.filter((c) => c.title.toLowerCase().includes(kw))
  }, [chapters, q])
  if (!open) return null
  return (
    <div className="book-catalog-overlay" data-reader="true" data-open="true" aria-hidden="false">
      <div role="dialog" aria-modal="true" aria-label="全部目录" className="book-catalog-sheet">
        <header className="book-catalog-header">
          <h2 title={bookName}>{bookName}</h2>
          <p>共 {total} 章</p>
          <button className="book-catalog-close" aria-label="关闭目录" onClick={onClose}>
            <X size={22} strokeWidth={2} aria-hidden />
          </button>
        </header>
        <div className="book-catalog-body">
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 8px 8px 0', padding: '0 12px', borderRadius: 10, border: '1px solid #eeefeb', background: '#f8f9f6', color: '#777d73', flexShrink: 0 }}
          >
            <Search size={16} strokeWidth={2} aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索章節"
              aria-label="搜索章節"
              type="search"
              style={{ border: 0, outline: 'none', background: 'transparent', height: 40, fontSize: 14, width: '100%', color: '#30332f' }}
            />
          </div>
          <div className="book-catalog-scroll-area" data-ready="true">
            <div className="book-catalog-list">
              {shown.map((c) => (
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
                  <small style={{ color: '#777d73', fontSize: 12, flexShrink: 0 }}>
                    {c.wordCount > 0 ? `${c.wordCount}字` : ''}
                  </small>
                </a>
              ))}
            </div>
            {hasMore && !q && (
              <button
                type="button"
                onClick={onLoadMore}
                style={{ display: 'block', margin: '12px auto', padding: '10px 24px', borderRadius: 999, border: '1px solid #eeefeb', background: '#f7f8f5', color: '#30332f', fontSize: 13 }}
              >
                加載更多章節
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function JiuxiaoRead({ chapterId }: { chapterId?: string }) {
  const { navigate } = usePublic()
  const [dark, toggleDark] = useJxTheme()
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchChapter>> | null>(null)
  const [err, setErr] = useState('')
  const [progress, setProgress] = useState(0)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catPage, setCatPage] = useState(1)
  const [catChapters, setCatChapters] = useState<TocChapter[]>([])
  const [catTotal, setCatTotal] = useState(0)
  const [catLoading, setCatLoading] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  // 加载态/错误态由 chapterId 与 data/err 推导, 不在 effect 里同步 setState
  const missing = !chapterId
  const fresh = !!data && data.chapter.id === chapterId && !err

  useEffect(() => {
    if (!chapterId) return
    let alive = true
    fetchChapter(chapterId)
      .then((d) => {
        if (!alive) return
        setData(d)
        setErr('')
        setProgress(0)
        scrollRef.current?.scrollTo({ top: 0 })
      })
      .catch((e: Error) => {
        if (!alive) return
        setErr(e.message || '章節加載失敗')
      })
    return () => {
      alive = false
    }
  }, [chapterId])

  // 目录加载更多 (300/页) — bookId 从已加载数据派生
  const bookId = data?.book.id || ''
  const loadCatalogPage = useCallback(
    (page: number) => {
      const bid = data?.book.id
      if (!bid) return
      setCatLoading(true)
      fetchBook(bid, page, 300)
        .then((d) => {
          setCatTotal(d.tocTotal)
          setCatChapters((prev) => {
            const seen = new Set(prev.map((c) => c.id))
            return [...prev, ...d.chapters.filter((c) => !seen.has(c.id))]
          })
          setCatPage(page)
        })
        .catch(() => {})
        .finally(() => setCatLoading(false))
    },
    [data],
  )

  const openCatalog = () => {
    setCatalogOpen(true)
    if (catChapters.length === 0) loadCatalogPage(1)
  }

  // 滚动进度
  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const max = el.scrollHeight - el.clientHeight
    setProgress(max > 0 ? Math.min(100, Math.round((el.scrollTop / max) * 1000) / 10) : 100)
  }, [])

  const paras = useMemo(() => (data ? toParagraphs(data.chapter.content) : []), [data])
  const backToBook = () => {
    if (bookId) navigate({ view: 'book', bookId })
    else navigate({ view: 'home' })
  }

  if (missing) {
    return (
      <div className="reader-entry-content min-h-screen w-full flex flex-col items-center" style={{ backgroundColor: '#dbc49e', ['--reader-width' as string]: '1000px' }}>
        <div role="status" className="p-12" style={{ color: '#382b19' }}>缺少章節參數</div>
      </div>
    )
  }

  if (!fresh) {
    return (
      <div className="reader-entry-content min-h-screen w-full flex flex-col items-center" style={{ backgroundColor: '#dbc49e', ['--reader-width' as string]: '1000px' }}>
        <div role="status" className="p-12" style={{ color: '#382b19' }}>{err || '正在加載章節…'}</div>
        {err && (
          <button type="button" onClick={backToBook} style={{ color: '#382b19', textDecoration: 'underline', fontSize: 14 }}>
            返回書籍詳情
          </button>
        )}
      </div>
    )
  }

  const ch = data.chapter

  return (
    <div
      className="reader-entry-content min-h-screen w-full flex flex-col items-center"
      data-reader-entry-key=""
      data-entry-pending="false"
      style={{ backgroundColor: dark ? '#121212' : '#dbc49e', ['--reader-width' as string]: '1000px' }}
    >
      {/* 移动端底栏 (reader-tools.fixed) */}
      <div
        className="reader-tools fixed bottom-0 left-0 right-0 z-50 border-t md:hidden"
        style={{ backgroundColor: dark ? '#1a1a1a' : '#dbc49e', color: dark ? '#a0a0a0' : '#382b19', borderColor: dark ? '#333' : '#c7b18d' }}
      >
        <button className="flex flex-col items-center gap-1 opacity-80 active:opacity-100" onClick={openCatalog}>
          <List size={20} strokeWidth={2} aria-hidden />
          <span className="text-[10px]">目录</span>
        </button>
        <button className="flex flex-col items-center gap-1 opacity-80 active:opacity-100" onClick={backToBook}>
          <BookOpen size={20} strokeWidth={2} aria-hidden />
          <span className="text-[10px]">书页</span>
        </button>
        <button aria-label={dark ? '当前夜间模式，切换到日间模式' : '当前日间模式，切换到夜间模式'} className="flex flex-col items-center gap-1 opacity-80 active:opacity-100" onClick={toggleDark}>
          {dark ? <Moon size={20} strokeWidth={2} aria-hidden /> : <Sun size={20} strokeWidth={2} aria-hidden />}
          <span className="text-[10px]">日间</span>
        </button>
        <button className="flex flex-col items-center gap-1 opacity-80 active:opacity-100" onClick={noop}>
          <Settings size={20} strokeWidth={2} aria-hidden />
          <span className="text-[10px]">设置</span>
        </button>
      </div>

      <div data-reader-surface="true" className="relative w-full">
        <div
          className="reader-pages-root"
          data-dark={dark ? 'true' : 'false'}
          data-mode="scroll"
          data-reader-ready="true"
          style={
            dark
              ? { ['--reader-paper' as string]: '#1a1a1a', ['--reader-ink' as string]: '#a0a0a0', ['--reader-panel' as string]: '#252525', ['--reader-width' as string]: '1000px', ['--reader-paragraph-gap' as string]: '0.72em', ['--reader-half-line' as string]: '15.4px' }
              : { ['--reader-paper' as string]: '#dbc49e', ['--reader-ink' as string]: '#382b19', ['--reader-panel' as string]: '#faf3e5', ['--reader-width' as string]: '1000px', ['--reader-paragraph-gap' as string]: '0.72em', ['--reader-half-line' as string]: '15.4px' }
          }
        >
          <section className="reader-frame" data-paper={!dark ? 'true' : undefined} aria-label="章节阅读">
            <header className="reader-status-top reader-mobile-header" data-open="true">
              <a className="reader-return" aria-label={`返回书籍详情：${ch.title}`} href="/" onClick={(e) => { e.preventDefault(); backToBook() }}>
                <ChevronLeft size={22} strokeWidth={2} aria-hidden />
                <span>{data.book.name}</span>
              </a>
            </header>
            <button className="reader-menu-access" aria-expanded="false" onClick={openCatalog}>
              阅读菜单
            </button>
            <div className="reader-page-window" tabIndex={0} aria-label="上下滚动阅读">
              <div className="reader-scroll-window" ref={scrollRef} onScroll={onScroll}>
                <div className="reader-scroll-chapter">
                  <div className="reader-text-window" style={{ overflow: 'visible' }}>
                    <div
                      className="reader-columns"
                      style={{
                        fontFamily: '"PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
                        fontSize: 22,
                        lineHeight: 1.4,
                      }}
                    >
                      <h1>{ch.title}</h1>
                      {paras.map((p, i) => (
                        <p key={i} className="reader-paragraph" data-marked="false" data-selected="false" tabIndex={0}>
                          <span className="reader-paragraph-text">{p}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                  <footer className="reader-status-bottom">
                    <div className="reader-progress" aria-label="阅读进度">
                      <span data-reader-page="true">1/1</span>
                      <span>{progress.toFixed(1)}%</span>
                    </div>
                  </footer>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* 桌面右侧工具栏 (reader-rail) */}
        <aside
          className="reader-rail"
          data-reader-rail="true"
          aria-label="阅读工具"
          style={{ backgroundColor: dark ? '#1a1a1a' : '#dbc49e', borderColor: dark ? '#333' : '#c7b18d', color: dark ? '#a0a0a0' : '#382b19' }}
        >
          <a title="书架" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>
            <Bookmark size={20} strokeWidth={2} aria-hidden />
          </a>
          <a title="书籍详情" href="/" onClick={(e) => { e.preventDefault(); backToBook() }}>
            <BookOpen size={20} strokeWidth={2} aria-hidden />
          </a>
          <hr style={{ borderColor: dark ? '#333' : '#c7b18d' }} />
          <button type="button" title="目录" onClick={openCatalog}>
            <List size={20} strokeWidth={2} aria-hidden />
          </button>
          <button type="button" title="上一章（Ctrl+←）" disabled={!data.prev} onClick={() => { if (data.prev) navigate({ view: 'read', bookId, chapterId: data.prev.id }) }}>
            <ArrowLeft size={20} strokeWidth={2} aria-hidden />
          </button>
          <button type="button" title="下一章（Ctrl+→）" disabled={!data.next} onClick={() => { if (data.next) navigate({ view: 'read', bookId, chapterId: data.next.id }) }}>
            <ArrowRight size={20} strokeWidth={2} aria-hidden />
          </button>
          <hr style={{ borderColor: dark ? '#333' : '#c7b18d' }} />
          <button type="button" aria-pressed="false" title="加入书架" onClick={noop}>
            <Bookmark size={20} strokeWidth={2} aria-hidden />
          </button>
          <button type="button" title={dark ? '切换到日间模式' : '切换到夜间模式'} onClick={toggleDark}>
            {dark ? <Moon size={20} strokeWidth={2} aria-hidden /> : <Sun size={20} strokeWidth={2} aria-hidden />}
          </button>
          <button type="button" title="设置" onClick={noop}>
            <Settings size={20} strokeWidth={2} aria-hidden />
          </button>
        </aside>
      </div>

      {/* 无脚本章节导航 (上一章/目录/下一章, 与源站 noscript 一致) */}
      <nav aria-label="章节导航" className="reader-end" style={{ display: 'flex', justifyContent: 'center', gap: '2rem', padding: '2rem', color: dark ? '#a0a0a0' : '#382b19' }}>
        <a href="/" onClick={(e) => { e.preventDefault(); if (data.prev) navigate({ view: 'read', bookId, chapterId: data.prev.id }) }} style={{ opacity: data.prev ? 1 : 0.4 }}>
          上一章
        </a>
        <a href="/" onClick={(e) => { e.preventDefault(); backToBook() }}>
          目录
        </a>
        <a href="/" onClick={(e) => { e.preventDefault(); if (data.next) navigate({ view: 'read', bookId, chapterId: data.next.id }) }} style={{ opacity: data.next ? 1 : 0.4 }}>
          下一章
        </a>
      </nav>

      <CatalogSheet
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        bookName={data?.book.name || '目錄'}
        total={catTotal}
        chapters={catChapters}
        onLoadMore={() => loadCatalogPage(catPage + 1)}
        hasMore={catChapters.length < catTotal}
        onPick={(c) => {
          setCatalogOpen(false)
          navigate({ view: 'read', bookId, chapterId: c.id })
        }}
        activeId={ch.id}
      />
    </div>
  )
}
