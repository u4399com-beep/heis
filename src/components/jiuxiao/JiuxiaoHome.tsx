// ============================================================
// 九霄中文网 1:1 复刻 — 首页
// mh-banner(Hero轮播) → 最近更新 → mh-list-band(书单×6) → 分类书库
// ============================================================
'use client'

import type { BookItem } from '../public/types'
import { usePublic } from '../public/ctx'
import { formatWords } from '../public/seo'
import { BookCover } from '../public/BookCover'
import { bookNavProps } from '../public/bits'
import { Star, ChevronRight, Clock, Library, TrendingUp } from 'lucide-react'
import { JX } from './tokens'
import type { ViewParams } from '../public/ctx'

function Skeleton() {
  return <div className="space-y-4"><div className="h-[148px] w-full animate-pulse rounded-lg" style={{ background: JX.soft }} /><div className="h-[200px] w-full animate-pulse rounded-lg" style={{ background: JX.soft }} /></div>
}

/** mh-banner — Hero 推荐书籍 */
function HeroBanner({ book }: { book: BookItem }) {
  const { navigate } = usePublic()
  return (
    <div
      className="relative overflow-hidden"
      style={{
        borderRadius: JX.bannerRadius,
        background: JX.bannerBg,
        minHeight: '116px',
        padding: '18px 20px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
      }}
    >
      <div className="pointer-events-none absolute inset-0" style={{ background: JX.bannerRadial }} />
      <div className="pointer-events-none absolute inset-0" style={{ background: JX.bannerOverlay }} />
      {/* 封面 (旋转5deg) */}
      <div
        className="relative shrink-0 cursor-pointer"
        style={{ width: '72px', height: '100px', transform: 'rotate(5deg)', background: JX.bannerCoverBg, border: `1px solid ${JX.bannerCoverBorder}`, boxShadow: JX.bannerCoverShadow, borderRadius: JX.coverRadius, overflow: 'hidden' }}
        {...bookNavProps(navigate, book.id)}
      >
        <BookCover name={book.name} cover={book.cover} className="h-full w-full" />
      </div>
      {/* 文案 */}
      <div className="relative min-w-0 flex-1 cursor-pointer" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} {...bookNavProps(navigate, book.id)}>
        <h2 style={{ margin: 0, fontFamily: JX.nameFont, fontSize: 'clamp(22px,6.2vw,26px)', fontWeight: 700, lineHeight: 1.28, color: JX.bannerText, textShadow: '0 1px 5px #0005', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
          {book.name}
        </h2>
        <div className="flex items-center gap-1.5 text-xs" style={{ color: JX.bannerSub }}>
          <span className="truncate">{book.author}</span><span>·</span>
          <span className="truncate">{book.category}</span><span>·</span>
          <span className="shrink-0">{formatWords(book.wordCount)}</span>
        </div>
        <p className="truncate text-xs" style={{ color: JX.bannerSub, opacity: 0.8 }}>{book.intro}</p>
      </div>
    </div>
  )
}

/** 最近更新列表 */
function RecentUpdates({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null
  return (
    <section className="rounded-lg p-5" style={{ background: JX.paper, borderRadius: JX.cardRadius, border: `1px solid ${JX.line}` }}>
      <div className="mb-4 flex items-center gap-2">
        <Clock className="h-4 w-4" style={{ color: JX.text }} />
        <h2 style={{ margin: 0, fontFamily: JX.nameFont, fontSize: 'clamp(20px,6.2vw,24px)', fontWeight: 900, letterSpacing: '2px', color: JX.text }}>最近更新</h2>
      </div>
      <div>
        {books.map((b) => (
          <div key={b.id} {...bookNavProps(navigate, b.id)} className="group flex cursor-pointer items-center gap-3 py-2.5" style={{ borderBottom: `1px solid ${JX.line}` }}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-bold" style={{ color: JX.text }}>{b.name}</h3>
                <span className="shrink-0 text-[11px]" style={{ color: JX.mlMuted }}>{b.category}</span>
              </div>
              <p className="mt-0.5 truncate text-xs" style={{ color: JX.mlMuted }}>{b.author} · {b.latestChapter || '暂无更新'}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1 text-[11px]" style={{ color: JX.rate }}>
              <Star className="h-2.5 w-2.5" style={{ fill: JX.rate, color: JX.rate }} />
              <span style={{ fontWeight: 700 }}>{(7 + (b.wordCount % 30) / 10).toFixed(1)}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** mh-list-band — 书单 band (feature大卡 + 横排小卡) */
function ListBand({ title, desc, tone, books }: { title: string; desc: string; tone: number; books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null
  const bgColor = JX.tones[tone % JX.tones.length]
  const feature = books[0]
  const cards = books.slice(1, 7)

  return (
    <section style={{ background: bgColor, padding: '24px 16px 26px' }}>
      <div className="mb-4 grid" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', alignItems: 'baseline', gap: '4px 12px' }}>
        <h2 style={{ margin: 0, fontFamily: JX.nameFont, fontSize: 'clamp(20px,6.2vw,24px)', fontWeight: 900, letterSpacing: '2px', color: JX.text }}>{title}</h2>
        <button className="flex items-center gap-0.5 text-xs hover:opacity-70" style={{ color: JX.text2 }} onClick={() => navigate({ view: 'category', cat: title } as ViewParams)}>
          全部 {books.length} 本 <ChevronRight className="h-3 w-3" />
        </button>
        <p style={{ margin: 0, gridColumn: '1/3', fontFamily: JX.serifFont, color: JX.mlMuted, fontSize: '13px', lineHeight: 1.6 }}>{desc}</p>
      </div>
      {/* feature + 横排卡片 */}
      <div className="flex gap-3 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
        {/* feature 大卡 */}
        <div className="shrink-0 cursor-pointer" style={{ display: 'flex', gap: '14px', width: '260px' }} {...bookNavProps(navigate, feature.id)}>
          <div style={{ width: '104px', height: '139px', borderRadius: JX.coverRadius, overflow: 'hidden', boxShadow: JX.cardShadow, background: JX.chip, flexShrink: 0 }}>
            <BookCover name={feature.name} cover={feature.cover} className="h-full w-full" />
          </div>
          <div className="flex min-w-0 flex-col" style={{ gap: '6px' }}>
            <h3 className="truncate" style={{ fontFamily: JX.serifFont, fontSize: '19px', fontWeight: 900, lineHeight: 1.3, color: JX.text }}>{feature.name}</h3>
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: JX.mlMuted }}>
              <Star className="h-3 w-3" style={{ fill: JX.rate, color: JX.rate }} />
              <span style={{ fontWeight: 700, color: JX.rate }}>{(7 + (feature.wordCount % 30) / 10).toFixed(1)}</span>
              <span>·</span><span className="truncate">{feature.category}</span><span>·</span><span className="shrink-0">{formatWords(feature.wordCount)}</span>
            </div>
            <p className="line-clamp-3 text-[13px]" style={{ color: JX.text2, lineHeight: 1.65 }}>{feature.intro}</p>
          </div>
        </div>
        {/* 横排小卡 */}
        {cards.map((b) => (
          <div key={b.id} className="shrink-0 cursor-pointer" style={{ width: '160px' }} {...bookNavProps(navigate, b.id)}>
            <div style={{ aspectRatio: '3/4', borderRadius: JX.coverRadius, overflow: 'hidden', boxShadow: JX.cardShadow, background: JX.chip, marginBottom: '4px' }}>
              <BookCover name={b.name} cover={b.cover} className="h-full w-full" />
            </div>
            <h3 className="truncate" style={{ fontSize: '14px', fontWeight: 600, lineHeight: 1.4, color: JX.text }}>{b.name}</h3>
            <div className="flex items-center gap-1 text-[11px]" style={{ color: JX.mlMuted }}>
              <Star className="h-2.5 w-2.5" style={{ fill: JX.rate, color: JX.rate }} />
              <span style={{ fontWeight: 700, color: JX.rate }}>{(7 + (b.wordCount % 30) / 10).toFixed(1)}</span>
            </div>
            <p className="truncate text-[11px]" style={{ color: JX.mlMuted }}>{b.category} · {formatWords(b.wordCount)}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 分类书库入口 */
function CategoryGrid({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  const cats = [...new Set(books.map((b) => b.category || '未分类'))].slice(0, 8)
  return (
    <section style={{ background: JX.paper, padding: '24px 16px 26px' }}>
      <div className="mb-4 flex items-center gap-2">
        <TrendingUp className="h-4 w-4" style={{ color: JX.text }} />
        <h2 style={{ margin: 0, fontFamily: JX.nameFont, fontSize: 'clamp(20px,6.2vw,24px)', fontWeight: 900, letterSpacing: '2px', color: JX.text }}>分类书库</h2>
      </div>
      <div className="grid grid-cols-4 gap-3 sm:grid-cols-6 md:grid-cols-8">
        {cats.map((cat) => (
          <button key={cat} className="flex flex-col items-center gap-1.5 rounded-lg p-2 transition-transform hover:scale-105" style={{ background: JX.chip, borderRadius: JX.cardRadius }} onClick={() => navigate({ view: 'category', cat } as ViewParams)}>
            <span className="text-sm font-medium" style={{ color: JX.text }}>{cat}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function JiuxiaoHome({ books, loading }: { books: BookItem[]; loading: boolean }) {
  if (loading || !books.length) return <Skeleton />

  // 分配: Hero 1 本, 最近更新 3 本, 其余全部分给书单 band
  // 书单 band 按 category 分组(无分类的按顺序分配), 每 band 至少 1 本
  const hero = books.slice(0, 1)
  const recent = books.slice(1, 4) // 减少到 3 本, 给 band 留更多
  const rest = books.slice(4)

  // 按 category 分组分配到 band
  const byCat = new Map<string, BookItem[]>()
  for (const b of rest) {
    const cat = b.category || '未分类'
    if (!byCat.has(cat)) byCat.set(cat, [])
    byCat.get(cat)!.push(b)
  }
  const catBooks = Array.from(byCat.values()).flat()

  // 将 rest 按轮询分配到各 band, 确保每 band 至少有 1 本
  const bandBooks: BookItem[][] = JX.bands.map(() => [])
  catBooks.forEach((b, i) => {
    bandBooks[i % JX.bands.length].push(b)
  })

  const bands = JX.bands.map((def, i) => ({
    ...def,
    books: bandBooks[i],
  })).filter((b) => b.books.length > 0)

  return (
    <div className="space-y-4">
      <HeroBanner book={hero[0]} />
      {recent.length > 0 && <RecentUpdates books={recent} />}
      {bands.map((band) => <ListBand key={band.title} {...band} />)}
      <CategoryGrid books={books} />
    </div>
  )
}
