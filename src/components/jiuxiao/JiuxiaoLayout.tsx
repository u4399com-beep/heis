// ============================================================
// 九霄中文网 1:1 复刻 — 主布局壳
// 1) 前后台模版分离: jiuxiaozw.com 全量真实 CSS (/jiuxiao.css) 仅在本组件
//    挂载时动态注入 <link>, 卸载时移除 —— 后台(AdminApp/globals.css)零污染
// 2) 结构与源站一致: main.min-h-screen > [桌面 dn 导航] > 视图 > footer
//    (阅读页全屏, 无 dn 导航)
// ============================================================
'use client'

import { useEffect } from 'react'
import { useState } from 'react'
import { JiuxiaoFooter } from './JiuxiaoFooter'
import { JxDesktopNav, JxSectionsNav } from './JiuxiaoChrome'
import { JiuxiaoHome } from './JiuxiaoHome'
import { JiuxiaoBook } from './JiuxiaoBook'
import { JiuxiaoRead } from './JiuxiaoRead'
import { JiuxiaoCategory } from './JiuxiaoCategory'
import { HomeIjj } from '../public/layouts/HomeIjj'
import { fetchBooks } from '../public/data'
import type { BookItem } from '../public/types'
import { usePublic } from '../public/ctx'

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
  const { site, theme } = usePublic()
  const [books, setBooks] = useState<BookItem[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    fetchBooks({ site: site.id, sort: 'latest', page: 1, size: 96 })
      .then((d) => { if (alive) { setBooks(d.books); setLoading(false) } })
      .catch(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [site.id])

  // 主题布局分发: ijj 主题(久久小说下载网 1:1 复刻)渲染 HomeIjj, 其余渲染 JiuxiaoHome
  if (theme.layout === 'ijj') return <HomeIjj books={books} loading={loading} />
  return <JiuxiaoHome books={books} loading={loading} />
}

export function JiuxiaoLayout({ view }: { view: JiuxiaoViewParams }) {
  const { theme } = usePublic()
  const isReadView = view.view === 'read'

  // 前后台模版分离 (关键):
  // - 仅前台视图挂载期间注入 jiuxiaozw.com 真实 CSS + body 标记类(源站 body 同款);
  // - 组件卸载(切回后台)立即移除, globals.css/shadcn 样式自动恢复;
  // - 后台 AdminApp 不经过本组件, 零污染。
  useEffect(() => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = '/jiuxiao.css'
    document.head.appendChild(link)
    // 源站 body class: --font-inter 变量(inter 字体) + body 背景/前景色
    document.body.classList.add('vLZL9q_variable')
    // body 字体走 class 级选择器(压过前台 Tailwind preflight 的 body font)
    const style = document.createElement('style')
    style.textContent =
      'body.vLZL9q_variable{font-family:var(--font-inter),Arial,Helvetica,sans-serif}'
    document.head.appendChild(style)
    return () => {
      document.head.removeChild(link)
      document.head.removeChild(style)
      document.body.classList.remove('vLZL9q_variable')
    }
  }, [])

  // 源站结构: 书籍页只有 dn 主导航(无栏目导航), 阅读页无页头页脚 (源站同款)
  const footerDesktopOnly = view.view === 'book'
  const isBookView = view.view === 'book'

  return (
    <>
      {!isReadView && (
        <>
          <JxDesktopNav />
          {!isBookView && <JxSectionsNav />}
        </>
      )}
      <main
        className="min-h-screen transition-colors duration-300"
        style={{ background: theme.vars.bg, color: theme.vars.text, fontFamily: theme.vars.fontFamily }}
      >
        {view.view === 'home' && <HomeContainer />}
        {view.view === 'book' && <JiuxiaoBook bookId={view.bookId} />}
        {view.view === 'read' && <JiuxiaoRead chapterId={view.chapterId} />}
        {view.view === 'search' && <JiuxiaoCategory q={view.q} page={view.page || 1} />}
        {view.view === 'category' && <JiuxiaoCategory cat={view.cat} page={view.page || 1} />}
        {view.view === 'keyword' && <JiuxiaoCategory q={view.tag} page={view.page || 1} />}
      </main>
      {!isReadView && <JiuxiaoFooter desktopOnly={footerDesktopOnly} />}
      {isReadView && <JiuxiaoFooter />}
    </>
  )
}
