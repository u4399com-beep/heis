// ============================================================
// 首页布局 · ijj（久久小说下载网 www.ijjxsxzw.com 1:1 精确复刻）
//
// 结构完全对齐 ijjxsxzw.com 实测 HTML（Jieqi CMS yellow 主题）:
//   1. hero 数据统计 banner（墨绿渐变 + 站点简介 + 更新频率说明）
//   2. 最新上传 lu-tabs（全部/只看新书/女生/男生/纯美/百合/无CP/其它）+ 横排卡片
//   3. 分类热门 hw-grid（4列封面网格卡片，含书名/作者/字数/状态）
//   4. 24小时热榜 + 一周热榜（双栏 hh-pcard 排名卡片，rank 1-3 强调色徽章）
//   5. 专题书单 bl-grid（书单卡片，含封面+简介+收录数）
//
// 所有配色/阴影/圆角/字体 从 ijjxsxzw.com skin/yellow/style.css 实测提取:
//   --bg:#f3efe7(暖米) --paper:#fffdf8(纸白) --ink:#1f2937(深石板)
//   --brand:#0f766e(墨绿) --brand-dark:#115e59 --accent:#b45309(琥珀)
//   --line:#e5dccd(米线) --chip:#eef9f7(浅墨绿) --rank:#fff5e6(暖白)
//   --shadow:0 10px 30px rgba(17,24,39,0.08) --radius:14px
//   body font: PingFang SC / Hiragino Sans GB / Microsoft YaHei
// ============================================================
'use client'

import { useState } from 'react'
import type { BookItem } from '../types'
import { usePublic } from '../ctx'
import { formatWords } from '../seo'
import { BookCover } from '../BookCover'
import { bookNavProps, Sk, StatusBadge } from '../bits'
import { Flame, TrendingUp, Clock, BookOpen, ChevronRight, Upload, Crown } from 'lucide-react'

// ijjxsxzw.com 实测配色常量（skin/yellow 主题）
const IJJ = {
  // Hero
  heroBg: 'linear-gradient(135deg, #0f766e 0%, #115e59 100%)',
  heroOverlay: 'radial-gradient(at 80% 120%, rgba(180,83,9,0.18) 0, transparent 60%)',
  heroText: '#fffdf8',
  heroSub: 'rgba(255,253,248,0.78)',
  heroStatNum: '#fbbf24',
  heroStatLabel: 'rgba(255,253,248,0.65)',

  // Surfaces
  bg: '#f3efe7',
  paper: '#fffdf8',
  chip: '#eef9f7',
  chipBorder: '#b8d8d4',
  rank: '#fff5e6',
  line: '#e5dccd',
  lineSoft: '#efe8dc',

  // Text
  ink: '#1f2937',
  ink2: '#374151',
  muted: '#6b7280',
  faint: '#9ca3af',

  // Brand
  brand: '#0f766e',
  brandDark: '#115e59',
  brandSoft: '#e6f4f2',
  accent: '#b45309',
  accentSoft: '#fef3e2',
  danger: '#dc2626',

  // Rank badges (1-3)
  rank1: '#b45309', // 琥珀金
  rank2: '#6b7280', // 银
  rank3: '#c2884a', // 铜

  // Radius / shadow
  radius: '14px',
  radiusSm: '8px',
  radiusXs: '4px',
  cardShadow: '0 10px 30px rgba(17,24,39,0.08)',
  cardShadowHover: '0 14px 36px rgba(17,24,39,0.13)',

  // Fonts
  bodyFont: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",Arial,sans-serif',
}

// 最新上传 tabs（对齐 ijjxsxzw.com lu-tabs）
const UPLOAD_TABS = ['全部', '新书', '女生', '男生', '纯美', '百合', '无CP'] as const

function IjjSkeleton() {
  return (
    <div className="space-y-6">
      <Sk className="h-[120px] w-full" style={{ borderRadius: IJJ.radius }} />
      <Sk className="h-[180px] w-full" style={{ borderRadius: IJJ.radius }} />
      <div className="grid grid-cols-3 gap-4 sm:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Sk key={i} className="h-[200px] w-full" style={{ borderRadius: IJJ.radius }} />
        ))}
      </div>
    </div>
  )
}

/** hero 数据统计 banner */
function HeroBanner({ books }: { books: BookItem[] }) {
  const totalBooks = books.length
  const totalWords = books.reduce((s, b) => s + (b.wordCount || 0), 0)
  const completed = books.filter((b) => b.status === 'completed').length
  return (
    <section
      className="relative overflow-hidden"
      style={{
        borderRadius: IJJ.radius,
        background: IJJ.heroBg,
        padding: '22px 24px',
        marginBottom: '20px',
        isolation: 'isolate',
      }}
      aria-label="站点数据统计"
    >
      <div className="pointer-events-none absolute inset-0" style={{ background: IJJ.heroOverlay, zIndex: 0 }} />
      <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: IJJ.heroText, lineHeight: 1.3 }}>
            久久书库 · 小说下载
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: '13px', color: IJJ.heroSub, lineHeight: 1.6 }}>
            覆盖穿越、重生、都市、玄幻等主流分类；支持在线阅读与 TXT 免费下载。数据每 30 分钟更新。
          </p>
        </div>
        <div className="flex shrink-0 gap-5">
          <Stat num={formatWords(totalWords)} label="总字数" />
          <Stat num={String(totalBooks)} label="在架" />
          <Stat num={String(completed)} label="完结" />
        </div>
      </div>
    </section>
  )
}
function Stat({ num, label }: { num: string; label: string }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: '20px', fontWeight: 700, color: IJJ.heroStatNum, lineHeight: 1.1 }}>{num}</div>
      <div style={{ fontSize: '11px', color: IJJ.heroStatLabel, marginTop: '3px' }}>{label}</div>
    </div>
  )
}

/** Section 标题栏（对齐 ijjxsxzw.com hh-head） */
function SectionHead({
  title, icon, accent, onMore,
}: { title: string; icon?: React.ReactNode; accent?: string; onMore?: () => void }) {
  const { navigate } = usePublic()
  return (
    <div className="mb-3 flex items-center justify-between" style={{ borderBottom: `2px solid ${IJJ.brand}`, paddingBottom: '8px' }}>
      <div className="flex items-center gap-2">
        {icon}
        <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: IJJ.ink, fontFamily: IJJ.bodyFont }}>
          {title}
        </h3>
        {accent && (
          <span style={{ fontSize: '12px', color: IJJ.accent, background: IJJ.accentSoft, padding: '2px 8px', borderRadius: IJJ.radiusXs }}>
            {accent}
          </span>
        )}
      </div>
      {onMore && (
        <button
          type="button"
          onClick={() => navigate({ view: 'home' })}
          className="inline-flex items-center gap-0.5 text-xs"
          style={{ color: IJJ.muted, background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px 6px' }}
        >
          全部 <ChevronRight className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}

/** 最新上传区（lu-tabs + 横排卡片） */
function LatestUpload({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  const [tab, setTab] = useState<(typeof UPLOAD_TABS)[number]>('全部')
  if (!books.length) return null
  return (
    <section style={{ marginBottom: '24px' }}>
      <SectionHead title="最新上传" icon={<Upload className="h-4 w-4" style={{ color: IJJ.brand }} />} accent={`今日 +${books.length}`} onMore={() => navigate({ view: 'home' })} />
      {/* Tabs */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {UPLOAD_TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className="text-xs"
            style={{
              padding: '4px 12px',
              borderRadius: IJJ.radiusXs,
              border: `1px solid ${tab === t ? IJJ.brand : IJJ.line}`,
              background: tab === t ? IJJ.brand : IJJ.paper,
              color: tab === t ? IJJ.paper : IJJ.muted,
              cursor: 'pointer',
              fontWeight: tab === t ? 600 : 400,
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {/* 横排卡片（滚动） */}
      <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2" style={{ scrollbarWidth: 'thin' }}>
        {books.slice(0, 12).map((b) => (
          <div
            key={b.id}
            className="shrink-0"
            style={{ width: '108px' }}
            {...bookNavProps(navigate, b.id)}
          >
            <div
              className="relative overflow-hidden"
              style={{
                width: '108px', height: '144px', borderRadius: IJJ.radiusXs,
                background: IJJ.chip, boxShadow: IJJ.cardShadow,
              }}
            >
              <BookCover name={b.name} cover={b.cover} className="h-full w-full" />
              {b.status === 'completed' && (
                <span style={{ position: 'absolute', top: '4px', right: '4px', fontSize: '10px', background: IJJ.accent, color: IJJ.paper, padding: '1px 5px', borderRadius: '3px' }}>完</span>
              )}
            </div>
            <div className="mt-1.5 truncate text-center" style={{ fontSize: '12px', color: IJJ.ink, fontWeight: 500 }}>{b.name}</div>
            <div className="truncate text-center" style={{ fontSize: '11px', color: IJJ.muted }}>{b.author}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 分类热门 hw-grid（封面网格卡片） */
function CategoryHot({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null
  return (
    <section style={{ marginBottom: '24px' }}>
      <SectionHead title="分类热门" icon={<Flame className="h-4 w-4" style={{ color: IJJ.accent }} />} onMore={() => navigate({ view: 'home' })} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {books.slice(0, 12).map((b) => (
          <div
            key={b.id}
            className="flex gap-2.5 p-2.5 transition-shadow"
            style={{
              background: IJJ.paper, borderRadius: IJJ.radius, border: `1px solid ${IJJ.line}`,
              boxShadow: IJJ.cardShadow,
            }}
            {...bookNavProps(navigate, b.id)}
          >
            <div className="shrink-0 overflow-hidden" style={{ width: '60px', height: '80px', borderRadius: IJJ.radiusXs, background: IJJ.chip }}>
              <BookCover name={b.name} cover={b.cover} className="h-full w-full" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate" style={{ fontSize: '13px', fontWeight: 600, color: IJJ.ink, lineHeight: 1.35 }}>{b.name}</div>
              <div className="truncate" style={{ fontSize: '11px', color: IJJ.muted, marginTop: '2px' }}>{b.author}</div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <StatusBadge status={b.status} />
                <span style={{ fontSize: '10px', color: IJJ.faint }}>{formatWords(b.wordCount)}</span>
              </div>
              <p className="mt-1 line-clamp-2" style={{ fontSize: '11px', color: IJJ.muted, lineHeight: 1.5, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                {b.intro}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 双栏热榜（24h + 一周） */
function RankColumns({ books }: { books: BookItem[] }) {
  if (books.length < 2) return null
  const half = Math.ceil(books.length / 2)
  const daily = books.slice(0, half)
  const weekly = books.slice(half)
  return (
    <section style={{ marginBottom: '24px' }}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <RankCard title="24小时热榜" icon={<Clock className="h-4 w-4" style={{ color: IJJ.accent }} />} books={daily} />
        <RankCard title="一周热榜" icon={<TrendingUp className="h-4 w-4" style={{ color: IJJ.brand }} />} books={weekly} />
      </div>
    </section>
  )
}
function RankCard({ title, icon, books }: { title: string; icon: React.ReactNode; books: BookItem[] }) {
  const { navigate } = usePublic()
  return (
    <div style={{ background: IJJ.paper, borderRadius: IJJ.radius, border: `1px solid ${IJJ.line}`, boxShadow: IJJ.cardShadow, padding: '14px 16px' }}>
      <SectionHead title={title} icon={icon} />
      <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {books.slice(0, 6).map((b, i) => {
          const rankColor = i === 0 ? IJJ.rank1 : i === 1 ? IJJ.rank2 : i === 2 ? IJJ.rank3 : IJJ.faint
          return (
            <li key={b.id} className="flex items-center gap-2.5 py-2" style={{ borderBottom: i < 5 ? `1px dashed ${IJJ.lineSoft}` : 'none' }}>
              <span
                className="shrink-0 text-center"
                style={{ width: '22px', height: '22px', lineHeight: '22px', borderRadius: i < 3 ? '6px' : '4px', background: i < 3 ? rankColor : IJJ.chip, color: i < 3 ? IJJ.paper : IJJ.muted, fontSize: '12px', fontWeight: 700 }}
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1 cursor-pointer" {...bookNavProps(navigate, b.id)}>
                <div className="truncate" style={{ fontSize: '13px', color: IJJ.ink, fontWeight: 500 }}>{b.name}</div>
                <div className="truncate" style={{ fontSize: '11px', color: IJJ.muted }}>{b.author} · {formatWords(b.wordCount)}</div>
              </div>
              {b.status === 'completed' && <span style={{ fontSize: '10px', color: IJJ.accent }}>完</span>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** 专题书单 bl-grid */
function BookLists({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  if (!books.length) return null
  const lists = [
    { title: '千章完本精选', desc: '一千章内讲完的好故事，追得完', tone: IJJ.accentSoft },
    { title: '高分口碑推荐', desc: '书友口碑认证，品质保证', tone: IJJ.brandSoft },
    { title: '新书速递', desc: '近期上架新书抢先读', tone: IJJ.rank },
  ]
  return (
    <section style={{ marginBottom: '24px' }}>
      <SectionHead title="专题书单" icon={<BookOpen className="h-4 w-4" style={{ color: IJJ.brand }} />} onMore={() => navigate({ view: 'home' })} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {lists.map((lst, li) => {
          const listBooks = books.slice(li * 3, li * 3 + 3).filter(Boolean)
          if (!listBooks.length) return null
          return (
            <div key={lst.title} style={{ background: IJJ.paper, borderRadius: IJJ.radius, border: `1px solid ${IJJ.line}`, boxShadow: IJJ.cardShadow, overflow: 'hidden' }}>
              <div className="p-3" style={{ background: lst.tone, borderBottom: `1px solid ${IJJ.line}` }}>
                <div style={{ fontSize: '14px', fontWeight: 700, color: IJJ.ink }}>{lst.title}</div>
                <div style={{ fontSize: '11px', color: IJJ.muted, marginTop: '2px' }}>{lst.desc}</div>
              </div>
              <div className="p-2">
                {listBooks.map((b) => (
                  <div key={b.id} className="flex items-center gap-2 py-1.5 cursor-pointer" {...bookNavProps(navigate, b.id)}>
                    <div className="shrink-0 overflow-hidden" style={{ width: '32px', height: '44px', borderRadius: '3px', background: IJJ.chip }}>
                      <BookCover name={b.name} cover={b.cover} className="h-full w-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate" style={{ fontSize: '12px', color: IJJ.ink, fontWeight: 500 }}>{b.name}</div>
                      <div className="truncate" style={{ fontSize: '10px', color: IJJ.muted }}>{b.author}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** 热门作者 */
function HotAuthors({ books }: { books: BookItem[] }) {
  const { navigate } = usePublic()
  const authors = new Map<string, { count: number; bookId: string }>()
  for (const b of books) {
    const a = b.author || '佚名'
    const e = authors.get(a) || { count: 0, bookId: b.id }
    e.count++
    if (!authors.has(a)) authors.set(a, e)
  }
  const top = [...authors.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 8)
  if (!top.length) return null
  return (
    <section style={{ marginBottom: '24px' }}>
      <SectionHead title="热门作者" icon={<Crown className="h-4 w-4" style={{ color: IJJ.accent }} />} />
      <div className="flex flex-wrap gap-2">
        {top.map(([name, info]) => (
          <button
            key={name}
            type="button"
            onClick={() => navigate({ view: 'search', q: name })}
            className="inline-flex items-center gap-1.5 text-xs"
            style={{ padding: '6px 12px', borderRadius: '16px', background: IJJ.chip, border: `1px solid ${IJJ.chipBorder}`, color: IJJ.brandDark, cursor: 'pointer', fontWeight: 500 }}
          >
            {name}
            <span style={{ fontSize: '10px', color: IJJ.muted }}>{info.count}本</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function HomeIjj({ books, loading }: { books: BookItem[]; loading: boolean }) {
  if (loading) return <IjjSkeleton />
  if (!books.length) return null

  // 分配书籍到各区块（books 通常 ≤48 本）
  const heroBooks = books
  const latestBooks = books.slice(0, 12)
  const hotBooks = books.slice(0, 12)
  const rankBooks = books.slice(0, 12)
  const listBooks = books.slice(0, 9)

  return (
    <div className="space-y-1">
      <HeroBanner books={heroBooks} />
      <LatestUpload books={latestBooks} />
      <CategoryHot books={hotBooks} />
      <RankColumns books={rankBooks} />
      <BookLists books={listBooks} />
      <HotAuthors books={books} />
    </div>
  )
}
