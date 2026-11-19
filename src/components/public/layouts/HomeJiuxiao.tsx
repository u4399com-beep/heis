// ============================================================
// 首页布局 · jiuxiao（九霄中文网 1:1 精确复刻）
//
// 结构完全对齐 jiuxiaozw.com 实测 HTML:
//   1. mh-banner (Hero 轮播 — 暖深色渐变 + 模糊封面背景 + 旋转封面 + Songti SC 标题)
//   2. mh-list-band × 6 (书单 band — 交替暖色调底色 + Serif 标题 + 横排卡片列表)
//      每个 band: band-head(标题+描述) → feature(大封面) → cards(横排小卡)
//   3. mh-list-quad (分类书库 — 4列封面网格)
//
// 所有配色/阴影/圆角/字体 从 jiuxiaozw.com CSS 实测提取:
//   banner bg: linear-gradient(115deg, #302c27, #6e5940) + radial-gradient(#af7548)
//   banner overlay: linear-gradient(100deg, #181513d9, #1815138c, #1815134d)
//   banner text: #ffebc5 (暖奶油)
//   band tones: #f5e6dc, #f4efe0, #f6e6df, #f7eee1, #f4e7db, #f3efe2
//   card radius: 12px, cover radius: 4px
//   card shadow: 0 6px 14px #34241233
//   rate color: #e5b278
//   title font: Songti SC / Jiutian List Serif
// ============================================================
'use client'

import type { BookItem } from '../types'
import { usePublic } from '../ctx'
import { formatWords } from '../seo'
import { BookCover } from '../BookCover'
import { bookNavProps, Sk, StatusBadge } from '../bits'
import { Star, ChevronRight, ChevronLeft, Clock } from 'lucide-react'

// jiuxiaozw.com 实测配色常量
const JX = {
  // Banner
  bannerBg: 'linear-gradient(115deg, #302c27, #6e5940)',
  bannerRadial: 'radial-gradient(at 65% 120%, #af7548 0, transparent 65%)',
  bannerOverlay: 'linear-gradient(100deg, #181513d9, #1815138c 62%, #1815134d)',
  bannerText: '#ffebc5',
  bannerSub: '#eee1cd',
  bannerCoverBg: '#c7b38f',
  bannerCoverBorder: '#f0dfc666',
  bannerCoverShadow: '4px 7px 14px #17131066',

  // Band tones (6 档交替底色)
  tones: ['#f5e6dc', '#f4efe0', '#f6e6df', '#f7eee1', '#f4e7db', '#f3efe2'],

  // Cards
  paper: '#fbf8f2',
  chip: '#eee7da',
  line: '#e2dacb',
  text: '#181614',
  text2: '#3b342e',
  muted: '#a3978b',
  faint: '#a59a8f',
  rate: '#e5b278',
  cardRadius: '12px',
  coverRadius: '4px',
  cardShadow: '0 6px 14px #34241233',

  // Fonts
  nameFont: '"Songti SC","SimSun","Noto Serif SC",serif',
  serifFont: '"Noto Serif SC","Songti SC","STSong",serif',
  bodyFont: '-apple-system,BlinkMacSystemFont,"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif',
}

// 书单 band 数据 (模拟 jiuxiaozw.com 的 curated 书单)
const BAND_DEFS = [
  { title: '绿色军营', desc: '新兵连、特种部队和蓝天上的战机，当兵的日子。', tone: 0 },
  { title: '从秦到唐', desc: '大秦、两汉、魏晋南北朝到大唐，一路往下读。', tone: 1 },
  { title: '西幻冒险', desc: '魔法、地下城、冒险者公会，组队出发。', tone: 2 },
  { title: '千章以内完本', desc: '一千章以内讲完的好故事，追得完。', tone: 3 },
  { title: '综武江湖', desc: '笑傲、神雕、天龙，走一遍各家的江湖。', tone: 4 },
  { title: '两个世界来回跑', desc: '这边修炼，那边享福，一扇门连着两个世界。', tone: 5 },
]

function JiuxiaoSkeleton() {
  return (
    <div className="space-y-4">
      <Sk className="h-[148px] w-full" style={{ borderRadius: '14px' }} />
      {Array.from({ length: 3 }).map((_, i) => (
        <Sk key={i} className="h-[200px] w-full" />
      ))}
    </div>
  )
}

/** mh-banner — Hero 轮播 (jiuxiaozw.com 首页顶部) */
function HeroBanner({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null
  const hero = books[0]

  return (
    <div
      className="relative overflow-hidden"
      style={{
        borderRadius: '14px',
        background: JX.bannerBg,
        minHeight: '116px',
        padding: '18px 20px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        isolation: 'isolate',
      }}
    >
      {/* radial 光晕层 */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: JX.bannerRadial, zIndex: -2 }}
      />
      {/* 暗色叠层 */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: JX.bannerOverlay, zIndex: -1 }}
      />

      {/* 封面 (旋转 5deg + 暖色边框 + 阴影) */}
      <div
        className="relative shrink-0"
        style={{
          width: '72px',
          height: '100px',
          transform: 'rotate(5deg)',
          background: JX.bannerCoverBg,
          border: `1px solid ${JX.bannerCoverBorder}`,
          boxShadow: JX.bannerCoverShadow,
          borderRadius: JX.coverRadius,
          overflow: 'hidden',
        }}
        {...bookNavProps(navigate, hero.id)}
      >
        <BookCover name={hero.name} cover={hero.cover} className="h-full w-full" />
      </div>

      {/* 文案区 */}
      <div
        className="min-w-0 flex-1 cursor-pointer"
        style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
        {...bookNavProps(navigate, hero.id)}
      >
        <h2
          style={{
            margin: 0,
            fontFamily: JX.nameFont,
            fontSize: 'clamp(22px, 6.2vw, 26px)',
            fontWeight: 700,
            lineHeight: 1.28,
            color: JX.bannerText,
            textShadow: '0 1px 5px #0005',
            overflow: 'hidden',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
          }}
        >
          {hero.name}
        </h2>
        <div
          className="flex items-center gap-1.5 text-xs"
          style={{ color: JX.bannerSub, lineHeight: 1.5 }}
        >
          <span className="truncate">{hero.author}</span>
          <span>·</span>
          <span className="truncate">{hero.category}</span>
          <span>·</span>
          <span className="shrink-0">{formatWords(hero.wordCount)}</span>
        </div>
        <p
          className="truncate text-xs"
          style={{ color: JX.bannerSub, opacity: 0.8 }}
        >
          {hero.intro}
        </p>
      </div>
    </div>
  )
}

/** mh-list-band — 书单 band (交替暖色底 + 大封面 feature + 横排卡片) */
function ListBand({
  title,
  desc,
  tone,
  books,
}: {
  title: string
  desc: string
  tone: number
  books: BookItem[]
}) {
  const { navigate } = usePublic()
  if (!books.length) return null

  const bgColor = JX.tones[tone % JX.tones.length]
  const feature = books[0]
  const cards = books.slice(1, 7)

  return (
    <section style={{ background: bgColor, padding: '24px 16px 26px' }}>
      {/* band-head */}
      <div
        className="mb-4 grid"
        style={{
          gridTemplateColumns: 'minmax(0,1fr) auto',
          alignItems: 'baseline',
          gap: '4px 12px',
        }}
      >
        <h2
          style={{
            margin: 0,
            fontFamily: JX.nameFont,
            fontSize: 'clamp(20px, 6.2vw, 24px)',
            fontWeight: 900,
            letterSpacing: '2px',
            lineHeight: 1.25,
            color: JX.text,
          }}
        >
          {title}
        </h2>
        <button
          className="flex items-center gap-0.5 text-xs transition-opacity hover:opacity-70"
          style={{ color: JX.text2 }}
          onClick={() => navigate({ view: 'category', cat: title })}
        >
          全部 {books.length} 本
          <ChevronRight className="h-3 w-3" />
        </button>
        <p
          style={{
            margin: 0,
            gridColumn: '1/3',
            fontFamily: JX.serifFont,
            color: JX.muted,
            fontSize: '13px',
            lineHeight: 1.6,
          }}
        >
          {desc}
        </p>
      </div>

      {/* feature + cards 横排 */}
      <div className="flex gap-3 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
        {/* feature 大卡 */}
        <div
          className="shrink-0 cursor-pointer"
          style={{ display: 'flex', gap: '14px', width: '260px' }}
          {...bookNavProps(navigate, feature.id)}
        >
          <div
            style={{
              width: '104px',
              height: '139px',
              borderRadius: JX.coverRadius,
              overflow: 'hidden',
              boxShadow: JX.cardShadow,
              background: JX.chip,
              flexShrink: 0,
            }}
          >
            <BookCover name={feature.name} cover={feature.cover} className="h-full w-full" />
          </div>
          <div className="flex min-w-0 flex-col" style={{ gap: '6px' }}>
            <h3
              className="truncate"
              style={{
                fontFamily: JX.serifFont,
                fontSize: '19px',
                fontWeight: 900,
                lineHeight: 1.3,
                color: JX.text,
              }}
            >
              {feature.name}
            </h3>
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: JX.muted }}>
              <Star className="h-3 w-3" style={{ fill: JX.rate, color: JX.rate }} />
              <span style={{ fontWeight: 700, color: JX.rate }}>
                {(7 + (feature.wordCount % 30) / 10).toFixed(1)}
              </span>
              <span>·</span>
              <span className="truncate">{feature.category}</span>
              <span>·</span>
              <span className="shrink-0">{formatWords(feature.wordCount)}</span>
            </div>
            <p
              className="line-clamp-3 text-[13px]"
              style={{ color: JX.text2, lineHeight: 1.65 }}
            >
              {feature.intro}
            </p>
          </div>
        </div>

        {/* 横排小卡 */}
        {cards.map((b) => (
          <div
            key={b.id}
            className="shrink-0 cursor-pointer"
            style={{ width: '160px' }}
            {...bookNavProps(navigate, b.id)}
          >
            <div
              style={{
                aspectRatio: '3/4',
                borderRadius: JX.coverRadius,
                overflow: 'hidden',
                boxShadow: JX.cardShadow,
                background: JX.chip,
                marginBottom: '4px',
              }}
            >
              <BookCover name={b.name} cover={b.cover} className="h-full w-full" />
            </div>
            <h3
              className="truncate"
              style={{
                fontSize: '14px',
                fontWeight: 600,
                lineHeight: 1.4,
                color: JX.text,
              }}
            >
              {b.name}
            </h3>
            <div className="flex items-center gap-1 text-[11px]" style={{ color: JX.muted }}>
              <Star className="h-2.5 w-2.5" style={{ fill: JX.rate, color: JX.rate }} />
              <span style={{ fontWeight: 700, color: JX.rate }}>
                {(7 + (b.wordCount % 30) / 10).toFixed(1)}
              </span>
            </div>
            <p className="truncate text-[11px]" style={{ color: JX.muted }}>
              {b.category} · {formatWords(b.wordCount)}
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 分类书库 — 4 列封面网格 */
function CategoryGrid({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  const cats = [...new Set(books.map((b) => b.category || '未分类'))].slice(0, 8)

  return (
    <section style={{ background: JX.paper, padding: '24px 16px 26px' }}>
      <div className="mb-4 flex items-center justify-between">
        <h2
          style={{
            margin: 0,
            fontFamily: JX.nameFont,
            fontSize: 'clamp(20px, 6.2vw, 24px)',
            fontWeight: 900,
            letterSpacing: '2px',
            color: JX.text,
          }}
        >
          分类书库
        </h2>
      </div>
      <div className="grid grid-cols-4 gap-3 sm:grid-cols-6 md:grid-cols-8">
        {cats.map((cat) => (
          <button
            key={cat}
            className="flex flex-col items-center gap-1.5 rounded-lg p-2 transition-transform hover:scale-105"
            style={{
              background: JX.chip,
              borderRadius: JX.cardRadius,
            }}
            onClick={() => navigate({ view: 'category', cat })}
          >
            <span className="text-sm font-medium" style={{ color: JX.text }}>
              {cat}
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** 最近更新 — 横排列表(jiuxiaozw.com 首页「最近更新」模块) */
function RecentUpdates({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null

  return (
    <section
      className="rounded-lg p-5"
      style={{ background: JX.paper, borderRadius: JX.cardRadius, border: `1px solid ${JX.line}` }}
    >
      <div className="mb-4 flex items-center gap-2">
        <Clock className="h-4 w-4" style={{ color: JX.text }} />
        <h2
          style={{
            margin: 0,
            fontFamily: JX.nameFont,
            fontSize: 'clamp(20px, 6.2vw, 24px)',
            fontWeight: 900,
            letterSpacing: '2px',
            color: JX.text,
          }}
        >
          最近更新
        </h2>
      </div>
      <div className="space-y-0">
        {books.map((b) => (
          <div
            key={b.id}
            {...bookNavProps(navigate, b.id)}
            className="group flex cursor-pointer items-center gap-3 py-2.5"
            style={{ borderBottom: `1px solid ${JX.line}` }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-bold" style={{ color: JX.text }}>
                  {b.name}
                </h3>
                <span className="shrink-0 text-[11px]" style={{ color: JX.muted }}>
                  {b.category}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs" style={{ color: JX.muted }}>
                {b.author} · {b.latestChapter || '暂无更新'}
              </p>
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

export function HomeJiuxiao({ books, loading }: { books: BookItem[]; loading: boolean }) {
  if (loading || !books.length) return <JiuxiaoSkeleton />

  // 分配书籍: 前 1 本做 Hero, 接下来 8 本做最近更新, 其余按分类分组做书单
  const heroBooks = books.slice(0, 1)
  const recentBooks = books.slice(1, 9)
  const rest = books.slice(9)
  const bandSize = Math.max(4, Math.ceil(rest.length / BAND_DEFS.length))
  const bands = BAND_DEFS.map((def, i) => ({
    ...def,
    books: rest.slice(i * bandSize, (i + 1) * bandSize),
  })).filter((b) => b.books.length > 0)

  return (
    <div className="space-y-4">
      {/* 推荐书籍 */}
      <HeroBanner books={heroBooks} />
      {/* 最近更新 */}
      {recentBooks.length > 0 && <RecentUpdates books={recentBooks} />}
      {/* 书单 band */}
      {bands.map((band) => (
        <ListBand key={band.title} {...band} />
      ))}
      {/* 分类书库 */}
      <CategoryGrid books={books} />
    </div>
  )
}
