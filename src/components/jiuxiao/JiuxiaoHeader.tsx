// ============================================================
// 九霄中文网 1:1 复刻 — 站点头部
// 直接使用 jiuxiaozw.com 的 CSS class 名(mh-shortcuts/dn-sections/book-search)
// 样式由 jiuxiao-theme.css 提供, 不用 inline style
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { Search, BookOpen, TrendingUp, Library, LayoutGrid } from 'lucide-react'
import { fetchCategories } from '../public/data'
import { usePublic } from '../public/ctx'
import type { CategoryItem } from '../public/types'
import type { ViewParams } from '../public/ctx'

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
    <header className="sticky top-0 z-50" style={{ background: 'var(--home-surface)', borderBottom: '1px solid var(--home-border)' }}>
      <div className="mx-auto max-w-5xl px-4">
        {/* 站名 + 登录/注册 + 搜索 */}
        <div className="flex items-center gap-3 py-2.5">
          <button onClick={() => navigate({ view: 'home' })} className="flex shrink-0 items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md text-sm font-black" style={{ background: 'linear-gradient(135deg, var(--home-accent), #e2a38b)', color: '#fff' }} aria-hidden>
              {site.name.slice(0, 1)}
            </span>
            <span className="text-base font-bold" style={{ color: 'var(--home-text)', fontFamily: '"Songti SC","SimSun",serif' }}>
              {site.name}
            </span>
          </button>
          <div className="hidden items-center gap-2 text-xs sm:flex">
            <button className="hover:opacity-70" style={{ color: 'var(--home-accent)' }}>登录</button>
            <span style={{ color: 'var(--home-muted)' }}>/</span>
            <button className="hover:opacity-70" style={{ color: 'var(--home-accent)' }}>注册</button>
          </div>
          <form onSubmit={onSearch} className="ml-auto flex-1 sm:max-w-xs">
            <div className="book-search relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--home-muted)' }} />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索书名或作者"
                className="book-search-field w-full py-1.5 pl-8 pr-3 text-sm outline-none"
                style={{ background: 'var(--home-soft)', borderRadius: '6px', border: '1px solid var(--home-border)', color: 'var(--home-text)' }}
              />
            </div>
          </form>
        </div>

        {/* mh-shortcuts: jiuxiaozw.com 原始 class */}
        <div className="mh-shortcuts" aria-label="找书入口">
          {shortcuts.map((s) => (
            <button key={s.label} onClick={() => navigate(s.view)}>
              <s.icon className="h-4 w-4" />
              {s.label}
            </button>
          ))}
        </div>

        {/* 分类导航 */}
        <div className="flex gap-1 overflow-x-auto py-2" style={{ scrollbarWidth: 'none' }}>
          {NAV_CATS.map((cat) => (
            <button key={cat} onClick={() => navigate({ view: 'category', cat } as ViewParams)}
              className="shrink-0 text-xs font-medium hover:opacity-70" style={{ color: 'var(--home-muted)', padding: '2px 8px' }}>
              {cat}
            </button>
          ))}
          {EXTRA_NAV.map((cat) => (
            <button key={cat} onClick={() => navigate({ view: 'category', cat } as ViewParams)}
              className="shrink-0 text-xs font-medium hover:opacity-70" style={{ color: 'var(--home-muted)', padding: '2px 8px' }}>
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
