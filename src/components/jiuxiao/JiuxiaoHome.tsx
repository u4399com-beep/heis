// ============================================================
// 九霄中文网 1:1 复刻 — 首页
// 使用 jiuxiaozw.com 原始 class 名(mh-banner/mh-list-band/mh-list-card等)
// 样式由 jiuxiao-theme.css 提供
// ============================================================
'use client'

import type { BookItem } from '../public/types'
import { usePublic } from '../public/ctx'
import { formatWords } from '../public/seo'
import { BookCover } from '../public/BookCover'
import { bookNavProps } from '../public/bits'
import { Star, ChevronRight, Clock, TrendingUp } from 'lucide-react'
import type { ViewParams } from '../public/ctx'

const TONES = ['#f5e6dc', '#f4efe0', '#f6e6df', '#f7eee1', '#f4e7db', '#f3efe2']
const BANDS = [
  { title: '绿色军营', desc: '新兵连、特种部队和蓝天上的战机，当兵的日子。', tone: 0 },
  { title: '从秦到唐', desc: '大秦、两汉、魏晋南北朝到大唐，一路往下读。', tone: 1 },
  { title: '西幻冒险', desc: '魔法、地下城、冒险者公会，组队出发。', tone: 2 },
  { title: '千章以内完本', desc: '一千章以内讲完的好故事，追得完。', tone: 3 },
  { title: '综武江湖', desc: '笑傲、神雕、天龙，走一遍各家的江湖。', tone: 4 },
  { title: '两个世界来回跑', desc: '这边修炼，那边享福，一扇门连着两个世界。', tone: 5 },
]

function Skeleton() {
  return <div className="space-y-4"><div className="h-[148px] w-full animate-pulse rounded-lg" style={{ background: 'var(--home-soft)' }} /><div className="h-[200px] w-full animate-pulse rounded-lg" style={{ background: 'var(--home-soft)' }} /></div>
}

function HeroBanner({ book }: { book: BookItem }) {
  const { navigate } = usePublic()
  return (
    <div className="mh-banner" {...bookNavProps(navigate, book.id)}>
      <div className="mh-cover" style={{ width: '72px', height: '100px', transform: 'rotate(5deg)', overflow: 'hidden', borderRadius: '4px' }}>
        <BookCover name={book.name} cover={book.cover} className="h-full w-full" />
      </div>
      <div className="mh-banner-copy">
        <h2>{book.name}</h2>
        <div className="mh-banner-sub">
          <span>{book.author}</span><span>·</span>
          <span>{book.category}</span><span>·</span>
          <span>{formatWords(book.wordCount)}</span>
        </div>
        <p style={{ opacity: 0.8 }}>{book.intro}</p>
      </div>
    </div>
  )
}

function RecentUpdates({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null
  return (
    <section style={{ background: 'var(--ml-paper)', borderRadius: '12px', border: '1px solid var(--ml-line)', padding: '20px' }}>
      <div className="mb-4 flex items-center gap-2">
        <Clock className="h-4 w-4" style={{ color: 'var(--home-text)' }} />
        <h2 style={{ fontFamily: '"Songti SC","SimSun",serif', fontSize: 'clamp(20px,6.2vw,24px)', fontWeight: 900, letterSpacing: '2px', color: 'var(--home-text)' }}>最近更新</h2>
      </div>
      <div>
        {books.map((b) => (
          <div key={b.id} {...bookNavProps(navigate, b.id)} className="mh-list-card" style={{ cursor: 'pointer' }}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="mh-list-title" style={{ fontSize: '14px' }}>{b.name}</h3>
                <span className="mh-list-meta shrink-0">{b.category}</span>
              </div>
              <p className="mh-list-meta" style={{ marginTop: '2px' }}>{b.author} · {b.latestChapter || '暂无更新'}</p>
            </div>
            <div className="mh-list-rate">
              <Star className="h-3 w-3" style={{ fill: 'currentColor', stroke: 'currentColor' }} />
              {(7 + (b.wordCount % 30) / 10).toFixed(1)}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function ListBand({ title, desc, tone, books }: { title: string; desc: string; tone: number; books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null
  const bgColor = TONES[tone % TONES.length]
  const feature = books[0]
  const cards = books.slice(1, 7)

  return (
    <section className="mh-list-band" data-tone={String(tone + 1)} style={{ background: bgColor, padding: '24px 16px 26px' }}>
      <div className="mh-list-band-head">
        <h2>{title}</h2>
        <button onClick={() => navigate({ view: 'category', cat: title } as ViewParams)}>
          全部 {books.length} 本 <ChevronRight className="inline h-3 w-3" />
        </button>
        <p>{desc}</p>
      </div>
      <div className="flex gap-3 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
        {/* Feature 大卡 */}
        <div className="mh-list-feature shrink-0 cursor-pointer" style={{ width: '260px' }} {...bookNavProps(navigate, feature.id)}>
          <div className="mh-list-cover" style={{ width: '104px', height: '139px', overflow: 'hidden' }}>
            <BookCover name={feature.name} cover={feature.cover} className="h-full w-full" />
          </div>
          <div className="mh-list-text">
            <h3 className="mh-list-title" style={{ fontFamily: '"Noto Serif SC","Songti SC",serif', fontSize: '19px', fontWeight: 900 }}>{feature.name}</h3>
            <div className="mh-list-rate"><Star className="h-3 w-3" style={{ fill: 'currentColor' }} />{(7 + (feature.wordCount % 30) / 10).toFixed(1)}<span className="mh-list-meta">·</span><span className="mh-list-meta">{feature.category}</span><span className="mh-list-meta">·</span><span className="mh-list-meta">{formatWords(feature.wordCount)}</span></div>
            <p className="mh-list-syn">{feature.intro}</p>
          </div>
        </div>
        {/* 横排小卡 */}
        {cards.map((b) => (
          <div key={b.id} className="shrink-0 cursor-pointer" style={{ width: '160px' }} {...bookNavProps(navigate, b.id)}>
            <div className="mh-list-cover" style={{ marginBottom: '4px' }}>
              <BookCover name={b.name} cover={b.cover} className="aspect-[3/4] w-full" />
            </div>
            <h3 className="mh-list-title" style={{ fontSize: '14px' }}>{b.name}</h3>
            <div className="mh-list-rate"><Star className="h-2.5 w-2.5" style={{ fill: 'currentColor' }} />{(7 + (b.wordCount % 30) / 10).toFixed(1)}</div>
            <p className="mh-list-meta">{b.category} · {formatWords(b.wordCount)}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

function CategoryGrid({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  const cats = [...new Set(books.map((b) => b.category || '未分类'))].slice(0, 8)
  return (
    <section style={{ background: 'var(--ml-paper)', padding: '24px 16px 26px' }}>
      <div className="mb-4 flex items-center gap-2">
        <TrendingUp className="h-4 w-4" style={{ color: 'var(--home-text)' }} />
        <h2 style={{ fontFamily: '"Songti SC","SimSun",serif', fontSize: 'clamp(20px,6.2vw,24px)', fontWeight: 900, letterSpacing: '2px', color: 'var(--home-text)' }}>分类书库</h2>
      </div>
      <div className="grid grid-cols-4 gap-3 sm:grid-cols-6 md:grid-cols-8">
        {cats.map((cat) => (
          <button key={cat} className="flex flex-col items-center gap-1.5 rounded-lg p-2 transition-transform hover:scale-105" style={{ background: 'var(--ml-chip)', borderRadius: '12px' }} onClick={() => navigate({ view: 'category', cat } as ViewParams)}>
            <span className="text-sm font-medium" style={{ color: 'var(--home-text)' }}>{cat}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function JiuxiaoHome({ books, loading }: { books: BookItem[]; loading: boolean }) {
  if (loading || !books.length) return <Skeleton />
  const hero = books.slice(0, 1)
  const recent = books.slice(1, 4)
  const rest = books.slice(4)
  const byCat = new Map<string, BookItem[]>()
  for (const b of rest) {
    const cat = b.category || '未分类'
    if (!byCat.has(cat)) byCat.set(cat, [])
    byCat.get(cat)!.push(b)
  }
  const catBooks = Array.from(byCat.values()).flat()
  const bandBooks: BookItem[][] = BANDS.map(() => [])
  catBooks.forEach((b, i) => { bandBooks[i % BANDS.length].push(b) })
  const bands = BANDS.map((def, i) => ({ ...def, books: bandBooks[i] })).filter((b) => b.books.length > 0)

  return (
    <div className="space-y-4">
      <HeroBanner book={hero[0]} />
      {recent.length > 0 && <RecentUpdates books={recent} />}
      {bands.map((band) => <ListBand key={band.title} {...band} />)}
      <CategoryGrid books={books} />
    </div>
  )
}
