// ============================================================
// 九霄中文网 1:1 复刻 — 主布局壳
// 使用 jiuxiaozw.com 的实际 CSS + 精确 class 名
// ============================================================
'use client'

import './jiuxiao-vars.css'

import { JiuxiaoHeader } from './JiuxiaoHeader'
import { JiuxiaoFooter } from './JiuxiaoFooter'
import { JiuxiaoHome } from './JiuxiaoHome'
import { JiuxiaoBook } from './JiuxiaoBook'
import { JiuxiaoRead } from './JiuxiaoRead'
import { JiuxiaoCategory } from './JiuxiaoCategory'
import { fetchBooks } from '../public/data'
import type { BookItem } from '../public/types'
import { usePublic } from '../public/ctx'
import { useEffect, useState } from 'react'

export interface JiuxiaoViewParams {
  view: string
  bookId?: string
  chapterId?: string
  q?: string
  cat?: string
  tag?: string
  page?: number
}

function HomeContainer() {
  const { site } = usePublic()
  const [books, setBooks] = useState<BookItem[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    fetchBooks({ site: site.id, sort: 'latest', page: 1, size: 48 })
      .then((d) => { if (alive) { setBooks(d.books); setLoading(false) } })
      .catch(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [site.id])

  return <JiuxiaoHome books={books} loading={loading} />
}

export function JiuxiaoLayout({ view }: { view: JiuxiaoViewParams }) {
  const isReadView = view.view === 'read'

  // 仅前台动态加载 jiuxiaozw.com 真实 CSS — 组件卸载时移除, 不影响后台
  // (后台用 globals.css + shadcn/ui + Tailwind, jiuxiao CSS 的全局重置会覆盖后台样式)
  useEffect(() => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = '/jiuxiao-theme.css'
    document.head.appendChild(link)
    return () => { document.head.removeChild(link) }
  }, [])

  return (
    <div className="flex min-h-screen flex-col" style={{ background: 'var(--home-background)', color: 'var(--home-text)' }}>
      {!isReadView && <JiuxiaoHeader />}
      <main className="w-full flex-1">
        {view.view === 'home' && <HomeContainer />}
        {view.view === 'book' && <JiuxiaoBook bookId={view.bookId} />}
        {view.view === 'read' && <JiuxiaoRead chapterId={view.chapterId} />}
        {view.view === 'search' && <JiuxiaoCategory q={view.q} page={view.page || 1} />}
        {view.view === 'category' && <JiuxiaoCategory cat={view.cat} page={view.page || 1} />}
        {view.view === 'keyword' && <JiuxiaoCategory q={view.tag} page={view.page || 1} />}
      </main>
      {!isReadView && <JiuxiaoFooter />}
    </div>
  )
}
