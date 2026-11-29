// ============================================================
// 九霄中文网 1:1 复刻 — 主布局壳
// JiuxiaoHeader + 内容区(按 view 分发) + JiuxiaoFooter
// 跳出原有 themes.ts / PublicSite 主题体系, 独立渲染
// 使用 usePublic().navigate 导航, 与 PublicSite 视图状态系统兼容
// ============================================================
'use client'

import { JiuxiaoHeader } from './JiuxiaoHeader'
import { JiuxiaoFooter } from './JiuxiaoFooter'
import { JiuxiaoHome } from './JiuxiaoHome'
import { JiuxiaoBook } from './JiuxiaoBook'
import { JiuxiaoRead } from './JiuxiaoRead'
import { JiuxiaoCategory } from './JiuxiaoCategory'
import { fetchBooks } from '../public/data'
import type { BookItem } from '../public/types'
import { usePublic } from '../public/ctx'
import { JX } from './tokens'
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

/** 首页数据容器 */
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
  // 阅读页不渲染 header/footer (全屏阅读体验)
  const isReadView = view.view === 'read'

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: JX.bg, fontFamily: JX.bodyFont, color: JX.text }}
    >
      {!isReadView && <JiuxiaoHeader />}
      <main className="flex-1">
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
