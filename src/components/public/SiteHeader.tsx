// ============================================================
// 站点头部 — 九霄中文网 1:1 复刻
// 结构: 站名 + 搜索框 + mh-shortcuts 四列导航(首页/排行/书单/分类) + 分类胶囊
// 配色从 jiuxiaozw.com CSS 实测提取:
//   mh-shortcuts bg: #fbf5ef, radius: 12px
//   按钮色: #5e554d, radius: 8px, min-height: 44px, font: 13px/500
//   分隔线: 1px solid #eadfd6, height: 18px
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { Search, BookOpen, TrendingUp, Library, LayoutGrid } from 'lucide-react'
import { fetchCategories } from './data'
import { usePublic } from './ctx'
import type { CategoryItem } from './types'
import type { ViewParams } from './ctx'

// jiuxiaozw.com 实测配色
const JX = {
  bg: '#fffaf7',
  surface: '#ffffff',
  text: '#181614',
  muted: '#85786e',
  border: '#e8ddd3',
  accent: '#ce3b42',
  soft: '#f7f0eb',
  shortcutsBg: '#fbf5ef',
  shortcutsRadius: '12px',
  shortcutsItemColor: '#5e554d',
  shortcutsItemRadius: '8px',
  shortcutsSeparator: '#eadfd6',
  searchBg: '#f4ece6',
  searchRadius: '8px',
}

function useCategories() {
  const [cats, setCats] = useState<CategoryItem[]>([])
  const [pending, setPending] = useState(true)
  useEffect(() => {
    let alive = true
    fetchCategories()
      .then((list) => { if (alive) { setCats(list); setPending(false) } })
      .catch(() => { if (alive) { setCats([]); setPending(false) } })
    return () => { alive = false }
  }, [])
  return { cats, pending }
}

export function SiteHeader() {
  const { site, navigate } = usePublic()
  const { cats, pending } = useCategories()
  const [q, setQ] = useState('')

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (q.trim()) navigate({ view: 'search', q: q.trim() } as ViewParams)
  }

  const shortcuts = [
    { icon: BookOpen, label: '首页', view: { view: 'home' } as ViewParams },
    { icon: TrendingUp, label: '排行', view: { view: 'category', cat: '排行' } as ViewParams },
    { icon: Library, label: '书单', view: { view: 'category', cat: '书单' } as ViewParams },
    { icon: LayoutGrid, label: '分类', view: { view: 'category' } as ViewParams },
  ]

  return (
    <header
      className="sticky top-0 z-50"
      style={{
        background: JX.surface,
        borderBottom: `1px solid ${JX.border}`,
        backdropFilter: 'blur(8px)',
      }}
    >
      <div className="mx-auto max-w-5xl px-4">
        {/* 第一行: 站名 + 搜索 */}
        <div className="flex items-center gap-4 py-3">
          <button
            onClick={() => navigate({ view: 'home' })}
            className="flex shrink-0 items-center gap-2"
          >
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-black"
              style={{ background: `linear-gradient(135deg, ${JX.accent}, #e2a38b)`, color: '#fff', borderRadius: '8px' }}
              aria-hidden
            >
              {site.name.slice(0, 1)}
            </span>
            <span
              className="text-lg font-bold tracking-wide"
              style={{ color: JX.text, fontFamily: '"Songti SC","SimSun",serif' }}
            >
              {site.name}
            </span>
          </button>

          <form onSubmit={onSearch} className="ml-auto flex-1 max-w-xs">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: JX.muted }}
              />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索书名或作者"
                className="w-full py-2 pl-9 pr-3 text-sm outline-none"
                style={{
                  background: JX.searchBg,
                  borderRadius: JX.searchRadius,
                  border: `1px solid ${JX.border}`,
                  color: JX.text,
                }}
              />
            </div>
          </form>
        </div>

        {/* mh-shortcuts: 四列导航 (jiuxiaozw.com 实测样式) */}
        <div
          className="mb-2 grid"
          style={{
            background: JX.shortcutsBg,
            borderRadius: JX.shortcutsRadius,
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            padding: '3px 6px',
            margin: '8px 0',
          }}
        >
          {shortcuts.map((s, i) => (
            <button
              key={s.label}
              onClick={() => navigate(s.view)}
              className="relative flex items-center justify-center gap-1.5"
              style={{
                color: JX.shortcutsItemColor,
                borderRadius: JX.shortcutsItemRadius,
                minHeight: '44px',
                fontSize: '13px',
                fontWeight: 500,
              }}
            >
              {i > 0 && (
                <span
                  className="pointer-events-none absolute left-0 top-1/2"
                  style={{
                    borderLeft: `1px solid ${JX.shortcutsSeparator}`,
                    height: '18px',
                    transform: 'translateY(-50%)',
                  }}
                />
              )}
              <s.icon className="h-4 w-4" />
              {s.label}
            </button>
          ))}
        </div>

        {/* 分类胶囊导航 */}
        <div className="admin-scroll flex gap-1.5 overflow-x-auto py-2" style={{ scrollbarWidth: 'thin' }}>
          <button
            onClick={() => navigate({ view: 'home' })}
            className="shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors"
            style={{
              background: JX.soft,
              color: JX.text,
              border: `1px solid ${JX.border}`,
            }}
          >
            全部
          </button>
          {pending
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-7 w-16 shrink-0 animate-pulse rounded-full" style={{ background: JX.soft }} />
              ))
            : cats.slice(0, 12).map((c) => (
                <button
                  key={c.id}
                  onClick={() => navigate({ view: 'category', cat: c.name } as ViewParams)}
                  className="shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors"
                  style={{
                    background: JX.soft,
                    color: JX.text,
                    border: `1px solid ${JX.border}`,
                  }}
                >
                  {c.name} {c._count?.books ? c._count.books : ''}
                </button>
              ))
          }
        </div>
      </div>
    </header>
  )
}
