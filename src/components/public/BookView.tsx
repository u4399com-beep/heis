// ============================================================
// 通用主题书籍详情 + 目录列表页 — 6 套独立主题模版(墨玉青/绯月/青瓷/暮云/霜白/鎏金)共用
// - 全部配色/圆角/阴影/标题字读 theme.vars: 暗色主题(墨玉青)零改造即可用;
//   与九霄 1:1 复刻件 JiuxiaoBook 互不依赖(本件只挂在 GenericThemeShell 下)
// - 结构: breadcrumb → hero(封面+信息+开始阅读/读最新章) → 简介+标签
//         → 最新章节(接口真实尾部 16 章, 不再从前 100 条推导) → 目录 → 移动端底部操作栏
// - 目录: 多列网格(1/2/3/4 列随断点; list/minimal 构图走密排文字行), 100 条/页;
//   顺序 = /api/public/book 按 idx 升序 → 第一页首条即第一章(「开始阅读」同口径);
//   「倒序」仅展示层翻转当前页; 翻页走 navigate({page}) 同步地址栏(可分享/可回退),
//   翻页期间保留上一页内容淡化展示(不塌缩成骨架), 数据到手后滚回目录区
// ============================================================
'use client'

import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, Clock3, Home, Loader2, Sparkles, User } from 'lucide-react'
import { fetchBook, type BookDetailData } from './data'
import { usePublic } from './ctx'
import { fmtDate, formatWords, withAlpha } from './seo'
import { BookCover } from './BookCover'
import { EmptyState, ErrorState, Sk, StatusBadge, TagCloud } from './bits'
import { ReadFirstButton } from './BookCard'
import type { TocChapter } from './types'

/** 目录每页条数(与接口 tocSize 上限一致) */
const TOC_PAGE_SIZE = 100

/** 列表态按 bookId|page 键控: 与当前键不一致即视为加载中(不在 effect 内同步 setState) */
interface Loaded {
  key: string
  data: BookDetailData
}

/* ---------------- 主题化骨架 ---------------- */

function BookSkeleton() {
  const cell: CSSProperties = { borderRadius: 8 }
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <Sk className="h-3.5 w-40" />
      <div className="flex gap-5 p-5" style={{ borderRadius: 8 }}>
        <Sk className="h-[139px] w-[104px] shrink-0" />
        <div className="flex-1 space-y-3 py-1">
          <Sk className="h-7 w-1/2" />
          <Sk className="h-4 w-1/3" />
          <Sk className="h-4 w-2/3" />
          <Sk className="h-10 w-44" />
        </div>
      </div>
      <Sk className="h-24 w-full" />
      <Sk className="h-20 w-full" />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 12 }).map((_, i) => (
          <Sk key={i} className="h-11 w-full" style={cell} />
        ))}
      </div>
    </div>
  )
}

/* ---------------- 区块卡片 ---------------- */

function SectionCard({ title, right, card, children }: { title: ReactNode; right?: ReactNode; card: CSSProperties; children: ReactNode }) {
  const { theme } = usePublic()
  return (
    <section className="p-4 sm:p-5" style={card} aria-label={typeof title === 'string' ? title : undefined}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold" style={{ color: theme.vars.text }}>
          {title}
        </h2>
        {right}
      </div>
      {children}
    </section>
  )
}

/* ---------------- 主组件 ---------------- */

export function BookView({ bookId, page = 1 }: { bookId?: string; page?: number }) {
  const { theme, navigate } = usePublic()
  const v = theme.vars
  const key = `${bookId || ''}|${page}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [err, setErr] = useState<{ key: string; msg: string } | null>(null)
  const [desc, setDesc] = useState(false)
  // 换书复位倒序开关(渲染期同步, 避免在 effect 内 setState)
  const [prevBook, setPrevBook] = useState(bookId)
  if (prevBook !== bookId) {
    setPrevBook(bookId)
    setDesc(false)
  }
  // 翻页后回滚到目录区(仅页内翻页触发; 直达深链首载不滚)
  const tocRef = useRef<HTMLElement>(null)
  const scrollTocRef = useRef(false)

  useEffect(() => {
    if (!bookId) return
    let alive = true
    fetchBook(bookId, page, TOC_PAGE_SIZE)
      .then((d) => { if (alive) { setLoaded({ key, data: d }); setErr(null) } })
      .catch((e: Error) => { if (alive) { setErr({ key, msg: e.message }); setLoaded(null) } })
    return () => { alive = false }
    // key 由 bookId/page 派生, 进依赖只为 lint 的 exhaustive-deps 口径
  }, [bookId, page, key])

  const fresh = loaded && loaded.key === key ? loaded.data : null
  // 同一本书的上一页数据: 翻页期间淡化展示(不塌缩); 换书不复用
  const stale = !fresh && loaded && loaded.data.book.id === bookId ? loaded.data : null
  const data = fresh || stale
  const pending = !fresh
  const error = err && err.key === key ? err.msg : ''

  // 新页数据到手后按需滚到目录区
  useEffect(() => {
    if (!fresh) return
    if (!scrollTocRef.current) return
    scrollTocRef.current = false
    tocRef.current?.scrollIntoView({ block: 'start' })
  }, [fresh])

  if (!bookId) return <EmptyState text="未指定书籍" hint="请从书籍列表进入" />
  if (error) return <ErrorState message="书籍加载失败" detail={error} />
  if (!data || !data.book) return <BookSkeleton />

  const { book, chapters, tocPage, tocTotalPages, tocTotal, latestChapters, tags } = data
  const first = chapters[0]
  const latest = latestChapters[0]
  const list = desc ? [...chapters].reverse() : chapters
  const start = chapters.length ? (tocPage - 1) * TOC_PAGE_SIZE + 1 : 0
  const end = (tocPage - 1) * TOC_PAGE_SIZE + chapters.length
  const dense = theme.layout === 'list' || theme.layout === 'minimal'
  const hasVolume = chapters.some((c) => c.volume && c.volume.trim())

  const card: CSSProperties = {
    background: v.surface,
    border: `1px solid ${v.border}`,
    borderRadius: v.radius,
    boxShadow: v.cardShadow === 'none' ? undefined : v.cardShadow,
  }
  const muted = { color: v.textMuted }
  const goPage = (p: number) => {
    scrollTocRef.current = true
    tocRef.current?.scrollIntoView({ block: 'start' })
    navigate({ view: 'book', bookId, page: Math.min(Math.max(1, p), tocTotalPages || 1) })
  }
  const openChapter = (c: TocChapter) => navigate({ view: 'read', chapterId: c.id })

  /* 目录单条(分卷/平铺共用); 悬停色经 CSS 变量注入(bg 类而非内联, 悬停才能生效) */
  const renderEntry = (c: TocChapter) => (
    <li key={c.id} className="min-w-0">
      <button
        type="button"
        onClick={() => openChapter(c)}
        className="flex min-h-[44px] w-full items-center gap-2 bg-(--toc-bg) truncate px-3 py-2 text-left text-sm transition-colors hover:bg-(--toc-hover)"
        style={{
          color: v.text,
          border: `1px solid ${dense ? withAlpha(v.border, 0.6) : v.border}`,
          borderRadius: v.radius,
        }}
        title={c.title}
        aria-label={`阅读 ${c.title}`}
      >
        <span className="w-8 shrink-0 text-right text-[11px] tabular-nums" style={muted}>{String(c.idx).padStart(2, '0')}</span>
        <span className="truncate">{c.title}</span>
        {/* 正文未采集的章(wordCount=0, 目录先行入库)如实标记, 避免读者点入看到空页误以为坏链 */}
        {c.wordCount === 0 && (
          <span className="ml-auto shrink-0 text-[10px]" style={muted}>待加载</span>
        )}
      </button>
    </li>
  )

  /* 分卷分组(仅当本页出现卷名; 连续同卷一组): 卷头作整行 li, 条目紧随(平铺扁平, 合法嵌套) */
  const renderToc = (): ReactNode => {
    if (!hasVolume) return list.map(renderEntry)
    const groups: { volume: string; items: TocChapter[] }[] = []
    for (const c of list) {
      const vol = c.volume || ''
      const last = groups[groups.length - 1]
      if (last && last.volume === vol) last.items.push(c)
      else groups.push({ volume: vol, items: [c] })
    }
    return groups.map((g, gi) => (
      <Fragment key={`vol-${gi}`}>
        <li className="col-span-full">
          <div className="flex items-center gap-2 pb-0.5 pt-1 text-xs font-bold tracking-[0.2em]" style={{ color: v.primary }}>
            <span className="truncate">{g.volume || '正文'}</span>
            <span className="h-px flex-1" style={{ background: withAlpha(v.primary, theme.dark ? 0.3 : 0.2) }} aria-hidden />
            <span className="shrink-0 font-normal tabular-nums" style={muted}>{g.items.length}章</span>
          </div>
        </li>
        {g.items.map(renderEntry)}
      </Fragment>
    ))
  }

  const gridCols = dense ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
  const pageBtn: CSSProperties = { border: `1px solid ${v.border}`, color: v.text, background: v.surfaceAlt, borderRadius: v.radius }
  const tocVars = {
    '--toc-bg': dense ? 'transparent' : v.surfaceAlt,
    '--toc-hover': withAlpha(v.primary, theme.dark ? 0.24 : 0.1),
  } as CSSProperties

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 pb-20 md:pb-4">
      {/* breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs" style={muted} aria-label="面包屑导航">
        <button type="button" onClick={() => navigate({ view: 'home' })} className="flex items-center gap-1 transition-opacity hover:opacity-70">
          <Home className="h-3.5 w-3.5" aria-hidden />
          首页
        </button>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        {book.category && (
          <>
            <button
              type="button"
              onClick={() => navigate({ view: 'category', cat: book.categoryId || book.category })}
              className="max-w-[8rem] truncate transition-opacity hover:opacity-70"
            >
              {book.category}
            </button>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </>
        )}
        <span className="truncate" style={{ color: v.text }}>{book.name}</span>
      </nav>

      {/* hero */}
      <section className="relative overflow-hidden p-4 sm:p-5" style={card} aria-label="书籍信息">
        {book.cover && (
          <div
            className="pointer-events-none absolute inset-0 opacity-10"
            style={{ backgroundImage: `url(${book.cover})`, backgroundSize: 'cover', backgroundPosition: 'center', filter: 'blur(20px)', transform: 'scale(1.2)' }}
            aria-hidden
          />
        )}
        <div className="relative flex gap-4 sm:gap-5">
          <div className="shrink-0" style={{ width: 104, height: 139 }}>
            <BookCover name={book.name} cover={book.cover} className="h-full w-full" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <h1 className="line-clamp-2 text-xl font-bold leading-tight sm:text-2xl" style={{ color: v.text, fontFamily: v.titleFont }}>
              {book.name}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" style={muted}>
              <button
                type="button"
                onClick={() => book.author && navigate({ view: 'search', q: book.author })}
                className="flex max-w-[12rem] items-center gap-1 transition-opacity hover:opacity-70"
                aria-label={`搜索作者 ${book.author || '佚名'}`}
              >
                <User className="h-4 w-4 shrink-0" aria-hidden />
                <span className="truncate">{book.author || '佚名'}</span>
              </button>
              <StatusBadge status={book.status} />
              {book.category && (
                <button
                  type="button"
                  onClick={() => navigate({ view: 'category', cat: book.categoryId || book.category })}
                  className="transition-opacity hover:opacity-70"
                  style={{ color: v.primary }}
                >
                  {book.category}
                </button>
              )}
              <span className="tabular-nums">{formatWords(book.wordCount)}</span>
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-xs" style={muted}>
              <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden />
              更新于 {fmtDate(book.updatedAt) || '未知'}
            </p>
            <p className="mt-1 line-clamp-1 text-xs" style={muted}>
              最新：<span style={{ color: v.text }}>{book.latestChapter || '暂无'}</span>
            </p>
            <div className="mt-auto flex flex-wrap gap-2 pt-3">
              <ReadFirstButton firstChapterId={first?.id} label="从第一章开始阅读" />
              {latest && (
                <button
                  type="button"
                  onClick={() => openChapter(latest)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 px-4 py-2 text-sm font-medium transition-opacity hover:opacity-85"
                  style={pageBtn}
                  aria-label={`阅读最新章节 ${latest.title}`}
                >
                  <Sparkles className="h-4 w-4" style={{ color: v.accent }} aria-hidden />
                  读最新章
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 简介 + 标签 */}
      <SectionCard title="简介" card={card}>
        <p className="text-sm leading-relaxed" style={{ color: v.text, whiteSpace: 'pre-wrap' }}>
          {book.intro || '暂无简介'}
        </p>
        {tags.length > 0 && (
          <div className="mt-3 border-t pt-3" style={{ borderColor: v.border }}>
            <TagCloud tags={tags.slice(0, 15).map((t) => t.tag)} />
          </div>
        )}
      </SectionCard>

      {/* 最新章节: 接口真实尾部(idx desc 16 条), 新→旧 */}
      {latestChapters.length > 0 && (
        <SectionCard
          title={<>最新章节 <span className="text-xs font-normal" style={muted}>· 新章在前</span></>}
          right={
            tocTotalPages > 1 ? (
              <button type="button" onClick={() => goPage(tocTotalPages)} className="text-xs transition-opacity hover:opacity-70" style={{ color: v.primary }}>
                目录尾页
                <ChevronRight className="ml-0.5 inline h-3 w-3" aria-hidden />
              </button>
            ) : undefined
          }
          card={card}
        >
          <ol className="admin-scroll grid max-h-72 grid-cols-1 gap-x-6 overflow-y-auto sm:grid-cols-2" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {latestChapters.slice(0, 12).map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => openChapter(c)}
                  className="flex min-h-[36px] w-full items-center gap-2 border-b py-1.5 text-left text-sm transition-colors hover:opacity-75"
                  style={{ color: v.text, borderColor: withAlpha(v.border, 0.6) }}
                  title={c.title}
                >
                  <BookOpen className="h-3.5 w-3.5 shrink-0" style={{ color: withAlpha(v.primary, 0.7) }} aria-hidden />
                  <span className="truncate">{c.title}</span>
                  <span className="ml-auto shrink-0 text-[11px] tabular-nums" style={muted}>第{c.idx}章</span>
                </button>
              </li>
            ))}
          </ol>
        </SectionCard>
      )}

      {/* 目录: 多列网格 + URL 分页 + 正/倒序 */}
      <section ref={tocRef} className="scroll-mt-48 p-4 sm:p-5" style={card} aria-label="章节目录" aria-busy={pending}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold" style={{ color: v.text }}>
            目录
            <span className="ml-1.5 text-xs font-normal tabular-nums" style={muted}>· 共 {tocTotal} 章</span>
            {tocTotal > TOC_PAGE_SIZE && (
              <span className="ml-1.5 text-xs font-normal tabular-nums" style={muted}>· 本页第 {start}–{end} 章</span>
            )}
            {pending && <Loader2 className="ml-1.5 inline h-3.5 w-3.5 animate-spin" aria-hidden />}
          </h2>
          <button
            type="button"
            onClick={() => setDesc((d) => !d)}
            className="inline-flex min-h-[32px] items-center gap-1 px-2.5 text-xs transition-opacity hover:opacity-75"
            style={pageBtn}
            aria-pressed={desc}
            aria-label={desc ? '切换为正序(从第一章起)' : '切换为倒序(最新章在前)'}
          >
            {desc ? '正序 ⇅' : '倒序 ⇅'}
          </button>
        </div>

        <div className={pending ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          {chapters.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <p className="text-sm" style={muted}>本页没有章节{tocTotal > 0 ? '(页码越界)' : ''}</p>
              {tocTotal > 0 && (
                <button type="button" onClick={() => goPage(tocTotalPages)} className="px-4 py-2 text-sm font-medium transition-opacity hover:opacity-85" style={{ background: v.primary, color: v.primaryText, borderRadius: v.radius }}>
                  前往目录尾页
                </button>
              )}
            </div>
          ) : (
            <ol className={`grid ${gridCols} gap-2`} style={{ listStyle: 'none', margin: 0, padding: 0, ...tocVars }} aria-label={`目录第 ${tocPage} 页`}>
              {renderToc()}
            </ol>
          )}
        </div>

        {tocTotalPages > 1 && (
          <nav className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: v.border }} aria-label="目录翻页">
            <div className="flex items-center gap-2">
              <button type="button" disabled={pending || tocPage <= 1} onClick={() => goPage(1)} className="inline-flex min-h-[36px] items-center gap-1 px-3 text-xs transition-opacity hover:opacity-75 disabled:cursor-not-allowed disabled:opacity-35" style={pageBtn} aria-label="目录首页">
                «首页
              </button>
              <button type="button" disabled={pending || tocPage <= 1} onClick={() => goPage(tocPage - 1)} className="inline-flex min-h-[36px] items-center gap-1 px-3 text-xs transition-opacity hover:opacity-75 disabled:cursor-not-allowed disabled:opacity-35" style={pageBtn} aria-label="上一页目录">
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
                上一页
              </button>
            </div>
            <span className="text-xs tabular-nums" style={muted}>第 {tocPage} / {tocTotalPages} 页</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={pending || tocPage >= tocTotalPages} onClick={() => goPage(tocPage + 1)} className="inline-flex min-h-[36px] items-center gap-1 px-3 text-xs transition-opacity hover:opacity-75 disabled:cursor-not-allowed disabled:opacity-35" style={pageBtn} aria-label="下一页目录">
                下一页
                <ChevronRight className="h-3.5 w-3.5" aria-hidden />
              </button>
              <button type="button" disabled={pending || tocPage >= tocTotalPages} onClick={() => goPage(tocTotalPages)} className="inline-flex min-h-[36px] items-center gap-1 px-3 text-xs transition-opacity hover:opacity-75 disabled:cursor-not-allowed disabled:opacity-35" style={pageBtn} aria-label="目录尾页">
                尾页»
              </button>
            </div>
          </nav>
        )}
      </section>

      {/* 移动端底部固定操作栏(尊重安全区) */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t md:hidden"
        style={{ background: withAlpha(v.surface, 0.96), borderColor: v.border, backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', boxShadow: '0 -8px 20px rgba(0,0,0,0.08)' }}
      >
        <div className="flex items-center gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <ReadFirstButton firstChapterId={first?.id} label="开始阅读" />
          {latest && (
            <button
              type="button"
              onClick={() => openChapter(latest)}
              className="flex min-h-[40px] min-w-0 flex-1 items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium transition-opacity hover:opacity-85"
              style={pageBtn}
              title={latest.title}
            >
              最新: <span className="truncate">{latest.title}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
