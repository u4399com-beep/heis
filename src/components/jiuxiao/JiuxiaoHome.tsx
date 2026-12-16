// ============================================================
// 九霄中文网 1:1 复刻 — 首页
// 桌面: div.desktop-home.rl  (rl-hero 今日推薦 + rl-band×12 + rl-more 書單)
// 移动: div.mobile-home      (mh-carousel 轮播 + mh-shortcuts + mh-lists band×12
//                             + mh-list-more 書單 + mh-feed-end + mh-bottom)
// 结构/class 名与 jiuxiaozw.com 完全一致, 样式来自 public/jiuxiao.css
// ============================================================
'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Star,
  ChevronRight,
  LayoutGrid,
  CalendarDays,
  Trophy,
  BookOpen,
} from 'lucide-react'
import { coverSrc } from '../public/seo'
import { usePublic } from '../public/ctx'
import type { BookItem } from '../public/types'
import {
  bookRating,
  fmtWan,
  timeAgo,
  statusTW,
  firstSent,
  secondSent,
  catBlurb,
  buildBands,
  pickFeatured,
  DESKTOP_LAYOUTS,
  DESKTOP_TONES,
  MOBILE_LAYOUTS,
  mobileTone,
  noop,
  type HomeBand,
} from './tokens'
import { JxMobileBottomNav, JxMobileTopbar } from './JiuxiaoChrome'
import { AdSlot } from '../public/AdSlot'

/** 封面图 (无封面时渲染同尺寸渐变占位, 不破坏布局) */
function Cover({ book, cls, eager = false }: { book: BookItem; cls: string; eager?: boolean }) {
  const src = coverSrc(book.cover)
  if (!src) {
    return (
      <span
        className={cls}
        aria-hidden="true"
        style={{ background: 'linear-gradient(135deg,#e6d3ba,#c3a27c)', display: 'block' }}
      />
    )
  }
  return (
     
    <img
      src={src}
      alt={`${book.name}封面`}
      className={cls}
      width={240}
      height={320}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
    />
  )
}

/** 评分星标 (rl-rate / mh-list-rate / rl-car-rate 共用, lucide star 与源站一致) */
function Rate({ v, cls }: { v: string; cls: string }) {
  return (
    <span className={cls} data-nosnippet="true" data-rated="true" aria-label={`評分：${v} 分`}>
      <Star size={24} strokeWidth={2} aria-hidden className="lucide lucide-star" />
      {v}
    </span>
  )
}

/** 书籍链接公共 props */
function useBookLink() {
  const { navigate } = usePublic()
  return (b: BookItem) => ({
    href: '/',
    onClick: (e: React.MouseEvent) => {
      e.preventDefault()
      navigate({ view: 'book', bookId: b.id })
    },
  })
}

function useCatLink() {
  const { navigate } = usePublic()
  return (cat: string) => ({
    href: '/',
    onClick: (e: React.MouseEvent) => {
      e.preventDefault()
      navigate({ view: 'category', cat })
    },
  })
}

// ==================== 桌面 rl-* ====================

function RlCards({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="rl-cards">
      {band.books.slice(0, 4).map((b) => (
        <a key={b.id} className="rl-hz" {...link(b)}>
          <Cover book={b} cls="rl-cover" />
          <div className="rl-card-text">
            <div className="rl-card-head">
              <b className="rl-title rl-one">{b.name}</b>
              <Rate v={bookRating(b.id)} cls="rl-rate" />
            </div>
            <span className="rl-meta rl-one">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
            <p className="rl-syn rl-clamp">{b.intro}</p>
            <p className="rl-note is-line rl-clamp">
              <span className="rl-note-label">編輯推薦</span>
              {firstSent(b.intro)}
            </p>
          </div>
        </a>
      ))}
    </div>
  )
}

function RlFeature({ band }: { band: HomeBand }) {
  const link = useBookLink()
  const [main, ...rest] = band.books
  if (!main) return null
  return (
    <div className="rl-feature">
      <a className="rl-feature-main" {...link(main)}>
        <Cover book={main} cls="rl-cover" />
        <div className="rl-feature-text">
          <b className="rl-title">{main.name}</b>
          <span className="rl-meta rl-meta-lead">
            <Rate v={bookRating(main.id)} cls="rl-rate" />
            <span className="rl-one">{(main.category || '') + ' · ' + fmtWan(main.wordCount)}</span>
          </span>
          <p className="rl-syn rl-clamp">{main.intro}</p>
          <p className="rl-note is-line rl-clamp">
            <span className="rl-note-label">編輯推薦</span>
            {firstSent(main.intro)}
          </p>
          <p className="rl-note is-quote rl-clamp">
            <span className="rl-note-label">書友短評</span>
            「{secondSent(main.intro)}」
          </p>
        </div>
      </a>
      <div className="rl-feature-side">
        {rest.slice(0, 4).map((b) => (
          <a key={b.id} className="rl-vbook" {...link(b)}>
            <Cover book={b} cls="rl-cover" />
            <b className="rl-title rl-clamp">{b.name}</b>
            <span className="rl-meta rl-meta-rate" style={{ marginTop: -4 }}>
              <span className="rl-one">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
              <Rate v={bookRating(b.id)} cls="rl-rate" />
            </span>
          </a>
        ))}
      </div>
    </div>
  )
}

function RlColumn({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="rl-column">
      {band.books.slice(0, 6).map((b) => (
        <a key={b.id} className="rl-vbook" {...link(b)}>
          <Cover book={b} cls="rl-cover" />
          <b className="rl-title rl-one">{b.name}</b>
          <span className="rl-meta rl-meta-rate" style={{ marginTop: -6 }}>
            <span className="rl-one">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
            <Rate v={bookRating(b.id)} cls="rl-rate" />
          </span>
          <p className="rl-syn rl-clamp">{b.intro}</p>
        </a>
      ))}
    </div>
  )
}

function RlCarousel({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="rl-carousel">
      <div className="rl-track">
        {band.books.slice(0, 6).map((b) => (
          <a key={b.id} className="rl-hz" {...link(b)}>
            <div className="rl-car-top">
              <Cover book={b} cls="rl-cover" />
              <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <b className="rl-title rl-clamp">{b.name}</b>
                <span className="rl-meta rl-one">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
                <Rate v={bookRating(b.id)} cls="rl-rate rl-car-rate" />
              </div>
            </div>
            <p className="rl-syn rl-clamp">{b.intro}</p>
            <p className="rl-note is-quote rl-clamp">
              <span className="rl-note-label">書友短評</span>
              「{secondSent(b.intro)}」
            </p>
          </a>
        ))}
      </div>
    </div>
  )
}

function RlShelf({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="rl-shelf">
      {band.books.slice(0, 8).map((b) => (
        <a key={b.id} className="rl-sb" {...link(b)}>
          <div className="rl-sb-cover">
            <Cover book={b} cls="rl-cover" />
            <div className="rl-peek" aria-hidden="true">
              <span className="rl-clamp">{b.intro}</span>
            </div>
          </div>
          <b className="rl-title rl-clamp">{b.name}</b>
          <span className="rl-meta rl-meta-rate" style={{ marginTop: -4 }}>
            <span className="rl-one">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
            <Rate v={bookRating(b.id)} cls="rl-rate" />
          </span>
        </a>
      ))}
    </div>
  )
}

function RlQuad({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="rl-quad">
      {band.books.slice(0, 4).map((b) => (
        <a key={b.id} className="rl-vbook" {...link(b)}>
          <Cover book={b} cls="rl-cover" />
          <b className="rl-title rl-one">{b.name}</b>
          <span className="rl-meta rl-meta-rate" style={{ marginTop: -6 }}>
            <span className="rl-one">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
            <Rate v={bookRating(b.id)} cls="rl-rate" />
          </span>
          <p className="rl-syn rl-clamp">{b.intro}</p>
        </a>
      ))}
    </div>
  )
}

const RL_BODY: Record<string, (p: { band: HomeBand }) => React.ReactNode> = {
  cards: RlCards,
  feature: RlFeature,
  column: RlColumn,
  carousel: RlCarousel,
  shelf: RlShelf,
  quad: RlQuad,
}

/** 桌面今日推薦 (rl-hero + rl-thumbs) */
function RlHero({ books }: { books: BookItem[] }) {
  const link = useBookLink()
  const [idx, setIdx] = useState(0)
  const cur = books[idx]
  if (!cur) return null
  const src = coverSrc(cur.cover)
  return (
    <section className="rl-hero" aria-label="今日推薦">
      <div className="rl-hero-main">
        <a className="rl-hero-art" aria-label={cur.name} {...link(cur)}>
          <span
            className="rl-hero-blur"
            aria-hidden="true"
            style={src ? { backgroundImage: `url("${src}")` } : undefined}
          />
          <Cover book={cur} cls="rl-cover" eager />
        </a>
        <div className="rl-hero-info">
          <h2 className="rl-clamp" style={{ ['--size' as string]: '40px' }}>
            <a {...link(cur)}>{cur.name}</a>
          </h2>
          <div className="rl-hero-tags">
            <span className="rl-hero-meta">{(cur.category || '') + ' · ' + fmtWan(cur.wordCount)}</span>
            <Rate v={bookRating(cur.id)} cls="rl-rate" />
          </div>
          <p className="rl-hero-desc rl-clamp">{cur.intro}</p>
          <p className="rl-note is-line rl-clamp">
            <span className="rl-note-label">編輯推薦</span>
            {firstSent(cur.intro)}
          </p>
          <div className="rl-hero-actions">
            <a className="rl-btn" {...link(cur)}>查看詳情</a>
          </div>
        </div>
      </div>
      <div className="rl-thumbs" style={{ ['--count' as string]: String(books.length) }}>
        {books.map((b, i) => (
          <button key={b.id} type="button" className="rl-thumb" aria-pressed={i === idx} onClick={() => setIdx(i)}>
            <Cover book={b} cls="rl-cover" />
            <span style={{ minWidth: 0 }}>
              <b className="rl-one">{b.name}</b>
              <span className="rl-one">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** 桌面更多書單 (rl-more + rl-colls) */
function RlMore({ colls }: { colls: HomeBand[] }) {
  const { navigate } = usePublic()
  if (colls.length === 0) return null
  return (
    <section className="rl-more" aria-label="更多書單">
      <div className="rl-more-in">
        <div className="rl-more-head">
          <h2>更多書單</h2>
          <a className="rl-all" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: colls[0]?.cat || '' }) }}>
            全部書單 →
          </a>
        </div>
        <div className="rl-colls">
          {colls.slice(0, 4).map((c) => (
            <a
              key={c.cat}
              className="rl-coll"
              href="/"
              onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: c.cat }) }}
            >
              <div className="rl-stack" aria-hidden="true">
                {c.books.slice(0, 3).map((b) => (
                  <Cover key={b.id} book={b} cls="rl-cover" />
                ))}
              </div>
              <b>{c.title}</b>
              <span className="rl-coll-blurb rl-one">{c.blurb}</span>
              <span className="rl-coll-books rl-one">{c.books.map((b) => b.name).join('、')}</span>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}

// ==================== 移动 mh-* ====================

/** 轮播: mh-carousel + mh-banner-track (首尾 clone 无缝循环) */
function MhCarousel({ books }: { books: BookItem[] }) {
  const link = useBookLink()
  const list = books.slice(0, 3)
  const n = list.length
  const trackRef = useRef<HTMLDivElement>(null)
  const [dot, setDot] = useState(0)
  const curRef = useRef(1)
  const lockRef = useRef(false)

  // 自动轮播 + 无缝循环 (全部通过 ref/定时器驱动 DOM 滚动, 不在 effect 里同步 setState)
  useEffect(() => {
    if (n < 2) return
    const jump = (to: number, smooth: boolean) => {
      const el = trackRef.current
      if (!el) return
      const w = el.clientWidth || 1
      lockRef.current = true
      el.scrollTo({ left: to * w, behavior: smooth ? 'smooth' : 'auto' })
      setTimeout(() => { lockRef.current = false }, smooth ? 460 : 60)
    }
    const t = setInterval(() => {
      const next = curRef.current + 1
      jump(next, true)
      if (next > n) {
        // 滑入首张 clone 后无声回跳到真实首张
        setTimeout(() => {
          curRef.current = 1
          setDot(0)
          jump(1, false)
        }, 480)
      } else {
        curRef.current = next
        setDot(next - 1)
      }
    }, 4000)
    return () => clearInterval(t)
  }, [n])

  if (n === 0) return null
  const slides = [list[n - 1], ...list, list[0]]
  return (
    <section className="mh-carousel" aria-label="每日精選推薦" aria-roledescription="輪播圖">
      <div
        className="mh-banner-track"
        data-banner-ready="true"
        ref={trackRef}
        onScroll={(e) => {
          if (lockRef.current) return
          const el = e.currentTarget
          const w = el.clientWidth || 1
          const pos = Math.round(el.scrollLeft / w) - 1
          if (pos >= 0 && pos < n) {
            curRef.current = pos + 1
            setDot(pos)
          }
        }}
      >
        {slides.map((b, i) => (
          <a
            key={`${b.id}-${i}`}
            className="mh-banner"
            data-banner-clone={i === 0 || i === n + 1 ? 'true' : undefined}
            tabIndex={i === 0 || i === n + 1 ? -1 : 0}
            aria-hidden={i === 0 || i === n + 1 ? 'true' : 'false'}
            aria-label={`推薦 ${((i - 1 + n) % n) + 1}/${n}：${b.name}`}
            {...link(b)}
          >
            <div className="mh-banner-backdrop" aria-hidden="true">
              <Cover book={b} cls="" eager={i === 1} />
            </div>
            <div className="mh-banner-copy">
              <h2>{b.name}</h2>
              <span className="mh-banner-sub">
                <span>{b.author}</span>
                <ChevronRight size={16} strokeWidth={2} aria-hidden />
              </span>
            </div>
            <div className="mh-cover">
              <Cover book={b} cls="" eager={i === 1} />
            </div>
          </a>
        ))}
      </div>
      <div className="mh-banner-controls">
        <div className="mh-banner-dots" aria-label="選擇推薦作品">
          {list.map((b, i) => (
            <button
              key={b.id}
              type="button"
              aria-label={`查看推薦：${b.name}`}
              aria-pressed={i === dot}
              onClick={() => {
                curRef.current = i + 1
                setDot(i)
                const el = trackRef.current
                if (el) el.scrollTo({ left: (i + 1) * (el.clientWidth || 1), behavior: 'smooth' })
              }}
            >
              <span />
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

/** 找書入口: mh-shortcuts (分類/新書/排行/書單) */
function MhShortcuts() {
  const { navigate } = usePublic()
  return (
    <nav className="mh-shortcuts" aria-label="找書入口">
      <button onClick={() => navigate({ view: 'category', cat: '' })}>
        <span className="mh-icon coral"><LayoutGrid size={24} strokeWidth={1.8} aria-hidden /></span>
        分類
      </button>
      <button onClick={() => navigate({ view: 'category', cat: '' })}>
        <span className="mh-icon rose"><CalendarDays size={24} strokeWidth={1.8} aria-hidden /></span>
        新書
      </button>
      <a href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: '' }) }}>
        <span className="mh-icon purple"><Trophy size={24} strokeWidth={1.8} aria-hidden /></span>
        排行
      </a>
      <a href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: '' }) }}>
        <span className="mh-icon amber"><BookOpen size={24} strokeWidth={1.8} aria-hidden /></span>
        書單
      </a>
    </nav>
  )
}

function MhCards({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="mh-list-cards" data-sheet="true">
      {band.books.slice(0, 4).map((b) => (
        <a key={b.id} className="mh-list-card" {...link(b)}>
          <Cover book={b} cls="mh-list-cover" />
          <div className="mh-list-text">
            <div className="mh-list-head">
              <h3 className="mh-list-title">{b.name}</h3>
              <Rate v={bookRating(b.id)} cls="mh-list-rate" />
            </div>
            <p className="mh-list-syn">{b.intro}</p>
            <div className="mh-list-foot">
              <span className="mh-list-meta">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
              <small className="mh-status mh-list-status" data-status={statusTW(b.status).key}>
                {statusTW(b.status).label}
              </small>
            </div>
          </div>
        </a>
      ))}
    </div>
  )
}

function MhFeature({ band }: { band: HomeBand }) {
  const link = useBookLink()
  const [main, ...rest] = band.books
  if (!main) return null
  return (
    <>
      <a className="mh-list-feature" {...link(main)}>
        <Cover book={main} cls="mh-list-cover" />
        <div className="mh-list-text">
          <h3 className="mh-list-title">{main.name}</h3>
          <div className="mh-list-head">
            <span className="mh-list-meta">{(main.category || '') + ' · ' + fmtWan(main.wordCount)}</span>
            <Rate v={bookRating(main.id)} cls="mh-list-rate" />
          </div>
          <p className="mh-list-syn">{main.intro}</p>
          <p className="mh-list-line">{firstSent(main.intro)}。</p>
        </div>
      </a>
      <div className="mh-list-side">
        {rest.slice(0, 4).map((b) => (
          <a key={b.id} className="mh-list-mini" {...link(b)}>
            <Cover book={b} cls="mh-list-cover" />
            <h3 className="mh-list-title">{b.name}</h3>
            <Rate v={bookRating(b.id)} cls="mh-list-rate" />
          </a>
        ))}
      </div>
    </>
  )
}

function MhColumn({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="mh-list-rail" role="region" aria-label={`${band.title}，左右滑動瀏覽`} tabIndex={0}>
      {band.books.slice(0, 6).map((b) => (
        <a key={b.id} className="mh-list-column" {...link(b)}>
          <Cover book={b} cls="mh-list-cover" />
          <h3 className="mh-list-title">{b.name}</h3>
          <div className="mh-list-head">
            <span className="mh-list-meta">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
            <Rate v={bookRating(b.id)} cls="mh-list-rate" />
          </div>
          <p className="mh-list-syn">{b.intro}</p>
        </a>
      ))}
    </div>
  )
}

function MhQuad({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="mh-list-quad">
      {band.books.slice(0, 4).map((b) => (
        <a key={b.id} className="mh-list-quad-book" {...link(b)}>
          <Cover book={b} cls="mh-list-cover" />
          <div className="mh-list-head">
            <h3 className="mh-list-title">{b.name}</h3>
            <Rate v={bookRating(b.id)} cls="mh-list-rate" />
          </div>
          <span className="mh-list-meta">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
          <p className="mh-list-syn">{b.intro}</p>
        </a>
      ))}
    </div>
  )
}

function MhWide({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="mh-list-rail" role="region" aria-label={`${band.title}，左右滑動瀏覽`} tabIndex={0}>
      {band.books.slice(0, 6).map((b) => (
        <a key={b.id} className="mh-list-wide" {...link(b)}>
          <div className="mh-list-wide-top">
            <Cover book={b} cls="mh-list-cover" />
            <div className="mh-list-text">
              <h3 className="mh-list-title">{b.name}</h3>
              <span className="mh-list-meta">{(b.category || '') + ' · ' + fmtWan(b.wordCount)}</span>
              <Rate v={bookRating(b.id)} cls="mh-list-rate" />
            </div>
          </div>
          <p className="mh-list-syn">{b.intro}</p>
          <p className="mh-list-line">{firstSent(b.intro)}。</p>
        </a>
      ))}
    </div>
  )
}

function MhSpine({ band }: { band: HomeBand }) {
  const link = useBookLink()
  return (
    <div className="mh-list-rail" role="region" aria-label={`${band.title}，左右滑動瀏覽`} tabIndex={0}>
      {band.books.slice(0, 8).map((b) => (
        <a key={b.id} className="mh-list-spine" {...link(b)}>
          <Cover book={b} cls="mh-list-cover" />
          <h3 className="mh-list-title">{b.name}</h3>
          <div className="mh-list-head">
            <span className="mh-list-meta mh-list-meta-stack">
              <span>{b.category || ''}</span>
              <span>{fmtWan(b.wordCount)}</span>
            </span>
            <Rate v={bookRating(b.id)} cls="mh-list-rate" />
          </div>
        </a>
      ))}
    </div>
  )
}

const MH_BODY: Record<string, (p: { band: HomeBand }) => React.ReactNode> = {
  cards: MhCards,
  feature: MhFeature,
  column: MhColumn,
  quad: MhQuad,
  carousel: MhWide,
  shelf: MhSpine,
}

/** 移动书单 band (mh-list-band + data-layout + data-tone) */
function MhBand({ band, layout, tone, idp }: { band: HomeBand; layout: string; tone: number; idp: string }) {
  const catLink = useCatLink()
  const Body = MH_BODY[layout] || MhCards
  return (
    <section
      className="mh-list-band"
      data-layout={layout}
      data-tone={tone}
      aria-labelledby={`mh-list-${idp}`}
    >
      <header className="mh-list-band-head">
        <h2 id={`mh-list-${idp}`}>{band.title}</h2>
        <a className="mh-list-all" aria-label={`${band.title}，全部 ${band.total} 本`} {...catLink(band.cat)}>
          全部 {band.total} 本
          <ChevronRight size={16} strokeWidth={2} aria-hidden />
        </a>
        <p>{band.blurb}</p>
      </header>
      <Body band={band} />
    </section>
  )
}

/** 移动更多書單: section.mh-list-more */
function MhMore({ colls }: { colls: HomeBand[] }) {
  const { navigate } = usePublic()
  if (colls.length === 0) return null
  return (
    <section className="mh-list-more" aria-labelledby="mh-list-more">
      <header>
        <h2 id="mh-list-more">更多書單</h2>
        <a className="mh-list-all" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: colls[0]?.cat || '' }) }}>
          全部書單
          <ChevronRight size={16} strokeWidth={2} aria-hidden />
        </a>
      </header>
      <div className="mh-list-collections">
        {colls.slice(0, 4).map((c) => (
          <a
            key={c.cat}
            className="mh-list-collection"
            href="/"
            onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: c.cat }) }}
          >
            <span className="mh-list-stack" aria-hidden="true">
              {c.books.slice(0, 3).map((b) => (
                <Cover key={b.id} book={b} cls="mh-list-cover" />
              ))}
            </span>
            <b>{c.title}</b>
            <span className="mh-list-blurb">{c.blurb}</span>
          </a>
        ))}
      </div>
    </section>
  )
}

// ==================== 主组件 ====================

export function JiuxiaoHome({ books, loading }: { books: BookItem[]; loading: boolean }) {
  const { navigate } = usePublic()

  const featured = useMemo(() => pickFeatured(books, 3), [books])
  const bands = useMemo(() => buildBands(books), [books])
  // 更多書單合集: 排在 band 后面的分类(不足 4 个时从头补)
  const colls = useMemo(() => {
    const extra = buildBands(books).slice(12, 16)
    if (extra.length >= 4) return extra
    const head = buildBands(books).slice(0, 4)
    return [...extra, ...head].slice(0, 4)
  }, [books])

  return (
    <>
      {/* 移动端首页 (源站: div.mobile-home.md:hidden) */}
      <div className="mobile-home md:hidden" data-home-href="/" aria-busy={loading ? 'true' : 'false'}>
        <JxMobileTopbar />
        <MhCarousel books={featured} />
        {/* 广告位: 首页主视觉下方(移动端轮播之后) */}
        <AdSlot slot="home_hero" className="my-2" />
        <MhShortcuts />
        <div className="mh-lists">
          {bands.map((band, i) => (
            <MhBand key={band.cat + i} band={band} layout={MOBILE_LAYOUTS[i % MOBILE_LAYOUTS.length]} tone={mobileTone(i)} idp={`${i}`} />
          ))}
        </div>
        <MhMore colls={colls} />
        {/* 广告位: 首页信息流插卡(移动端信息流尾部) */}
        <AdSlot slot="home_feed" className="my-2" />
        <p className="mh-feed-end">
          今天的好書先逛到這裡
          <button type="button" onClick={() => navigate({ view: 'category', cat: '' })}>
            去分類發現更多 <ChevronRight size={15} strokeWidth={2} aria-hidden />
          </button>
        </p>
        <JxMobileBottomNav />
      </div>

      {/* 桌面首页 (源站: div.desktop-home.rl.hidden.md:block) */}
      <div className="desktop-home rl hidden md:block">
        {/* 广告位: 首页主视觉下方(桌面 Hero 之上, 同源站横幅槽位) */}
        <AdSlot slot="home_hero" className="my-2" />
        <RlHero books={featured} />
        {bands.map((band, i) => {
          const layout = DESKTOP_LAYOUTS[i % DESKTOP_LAYOUTS.length]
          const tone = DESKTOP_TONES[i % DESKTOP_TONES.length]
          const Body = RL_BODY[layout] || RlCards
          return (
            <section key={band.cat + i} className={`rl-band rl-tone-${tone}`} aria-label={band.title}>
              <div className="rl-bin">
                <header className="rl-lead">
                  <h2>
                    <a href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: band.cat }) }}>{band.title}</a>
                  </h2>
                  <p>{band.blurb}</p>
                  <a className="rl-all" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'category', cat: band.cat }) }}>
                    全部 {band.total} 本 →
                  </a>
                </header>
                <Body band={band} />
              </div>
            </section>
          )
        })}
        {/* 广告位: 首页信息流插卡(桌面 band 流与书单合集之间) */}
        <AdSlot slot="home_feed" className="my-3" />
        <RlMore colls={colls} />
      </div>

      {loading && (
        <p role="status" style={{ textAlign: 'center', padding: 24, color: '#85786e', fontSize: 13 }}>
          正在加載書籍…
        </p>
      )}
      {!loading && books.length === 0 && (
        <p role="status" style={{ textAlign: 'center', padding: 48, color: '#85786e', fontSize: 14 }}>
          書庫還是空的，先到後台採集幾本書吧。
        </p>
      )}
    </>
  )
}

/** 导出 noop 供老引用兼容 */
export { noop }
