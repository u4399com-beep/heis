// ============================================================
// 九霄中文网 1:1 复刻 — 站点头部
// 结构: 站名+登录/注册+搜索 → mh-shortcuts(首页/排行/书单/分类) → 分类导航(全分类)
// 配色实测: shortcuts bg #fbf5ef, item #5e554d, separator #eadfd6
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { Search, BookOpen, TrendingUp, Library, LayoutGrid } from 'lucide-react'
import { fetchCategories } from '../public/data'
import { usePublic } from '../public/ctx'
import type { CategoryItem } from '../public/types'
import type { ViewParams } from '../public/ctx'
import { JX } from './tokens'

// jiuxiaozw.com 实测分类导航(全量 19 个 + 完本/新书/论坛)
const NAV_CATS = ['玄幻', '奇幻', '武侠', '仙侠', '都市', '现实', '历史', '军事', '游戏', '体育', '科幻', '悬疑', '轻小说', '言情', '文学']
const EXTRA_NAV = ['完本', '新书', '论坛']

export function JiuxiaoHeader() {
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
      style={{ background: JX.surface, borderBottom: `1px solid ${JX.border}` }}
    >
      <div className="mx-auto max-w-5xl px-4">
        {/* 第一行: 站名 + 登录/注册 + 搜索 */}
        <div className="flex items-center gap-3 py-2.5">
          <button onClick={() => navigate({ view: 'home' })} className="flex shrink-0 items-center gap-2">
            <span
              className="flex h-7 w-7 items-center justify-center rounded-md text-sm font-black"
              style={{ background: `linear-gradient(135deg, ${JX.accent}, #e2a38b)`, color: '#fff', borderRadius: '6px' }}
              aria-hidden
            >
              {site.name.slice(0, 1)}
            </span>
            <span className="text-base font-bold tracking-wide" style={{ color: JX.text, fontFamily: JX.nameFont }}>
              {site.name}
            </span>
          </button>

          {/* 登录/注册 */}
          <div className="hidden flex items-center gap-2 text-xs sm:flex" style={{ color: JX.muted }}>
            <button className="hover:opacity-70" style={{ color: JX.accent }}>登录</button>
            <span>/</span>
            <button className="hover:opacity-70" style={{ color: JX.accent }}>注册</button>
          </div>

          {/* 搜索框 */}
          <form onSubmit={onSearch} className="ml-auto flex-1 sm:max-w-xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: JX.muted }} />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索书名或作者"
                className="w-full py-1.5 pl-8 pr-3 text-sm outline-none"
                style={{ background: JX.soft, borderRadius: '6px', border: `1px solid ${JX.border}`, color: JX.text }}
              />
            </div>
          </form>
        </div>

        {/* mh-shortcuts: 四列导航 (jiuxiaozw.com 实测样式) */}
        <div
          className="grid"
          style={{
            background: '#fbf5ef',
            borderRadius: '12px',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            padding: '3px 6px',
            margin: '4px 0',
          }}
        >
          {shortcuts.map((s, i) => (
            <button
              key={s.label}
              onClick={() => navigate(s.view)}
              className="relative flex items-center justify-center gap-1.5"
              style={{ color: '#5e554d', borderRadius: '8px', minHeight: '40px', fontSize: '13px', fontWeight: 500 }}
            >
              {i > 0 && (
                <span
                  className="pointer-events-none absolute left-0 top-1/2"
                  style={{ borderLeft: `1px solid #eadfd6`, height: '18px', transform: 'translateY(-50%)' }}
                />
              )}
              <s.icon className="h-4 w-4" />
              {s.label}
            </button>
          ))}
        </div>

        {/* 分类导航: 全分类 + 完本/新书/论坛 */}
        <div className="flex gap-1 overflow-x-auto py-2" style={{ scrollbarWidth: 'none' }}>
          {NAV_CATS.map((cat) => (
            <button
              key={cat}
              onClick={() => navigate({ view: 'category', cat } as ViewParams)}
              className="shrink-0 text-xs font-medium hover:opacity-70"
              style={{ color: JX.muted, padding: '2px 8px' }}
            >
              {cat}
            </button>
          ))}
          {EXTRA_NAV.map((cat) => (
            <button
              key={cat}
              onClick={() => navigate({ view: 'category', cat } as ViewParams)}
              className="shrink-0 text-xs font-medium hover:opacity-70"
              style={{ color: JX.muted, padding: '2px 8px' }}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>
    </header>
  )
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
