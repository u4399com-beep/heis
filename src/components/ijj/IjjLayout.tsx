// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 主布局壳
// 职责与 JiuxiaoLayout 同构, 但样式/结构完全独立:
// 1) 样式隔离: 按视图注入 public/ijj.css(基础) + 页面专属样式(ijj-home/book/category/
//    search/reader.css), 正文页只注入 ijj-read.css(源站正文页仅加载 read.css, 独立设计);
//    卸载即移除, 后台(globals.css / shadcn)与九霄主题零污染。
// 2) html/body 钩子与源站一致: html.has-top-theme.has-top-qd; 书籍页 html[data-book-style=paper]
//    + body.page-info; 正文页 html[data-read-theme=5][data-read-pal=5] + 主题变量 + body.read-v3。
// 3) 外壳: 固定顶栏(IjjTopNav) → [非阅读页] div.wrap(搜索头 + 页面 + 页脚) / [目录页] 页面
//    本体 / [正文页] 页面本体(自带页脚) → 右下浮动工具。
// 页面组件契约(各组件内部自行 SEO):
//   IjjHome / IjjBook({bookId}) / IjjReaderIndex({bookId}) / IjjChapter({chapterId})
//   / IjjCategory({cat?, q?, page?})  —— 均渲染 main.layout(section+aside) 或自身根容器,
//   搜索头与页脚由本壳统一渲染。
// ============================================================
'use client'

import { useEffect } from 'react'
import { usePublic } from '../public/ctx'
import { clearIjjNight } from './tokens'
import { IjjTopNav, IjjSearchHeader, IjjFloatTools } from './IjjChrome'
import { IjjFooter } from './IjjFooter'
import { IjjHome } from './IjjHome'
import { IjjBook } from './IjjBook'
import { IjjReaderIndex, IjjChapter } from './IjjRead'
import { IjjCategory } from './IjjCategory'

export interface IjjViewParams {
  view: string
  bookId?: string
  chapterId?: string
  q?: string
  tag?: string
  cat?: string
  page?: number
}

/** 页面专属样式表(级联: 基础 ijj.css → 本表; 正文页不加载基础表, 与源站一致) */
function pageCssOf(view: IjjViewParams): { href: string; withBase: boolean } {
  if (view.view === 'read') {
    return view.chapterId ? { href: '/ijj-read.css', withBase: false } : { href: '/ijj-reader.css', withBase: true }
  }
  switch (view.view) {
    case 'home': return { href: '/ijj-home.css', withBase: true }
    case 'book': return { href: '/ijj-book.css', withBase: true }
    case 'category': return { href: '/ijj-category.css', withBase: true }
    case 'search': case 'keyword': return { href: '/ijj-search.css', withBase: true }
    default: return { href: '/ijj-home.css', withBase: true }
  }
}

export function IjjLayout({ view }: { view: IjjViewParams }) {
  const isChapter = view.view === 'read' && !!view.chapterId
  const isReaderIndex = view.view === 'read' && !view.chapterId
  const isBook = view.view === 'book'
  const isReadView = isChapter || isReaderIndex
  const { href, withBase } = pageCssOf(view)

  // 样式注入 + html/body 钩子(按视图切换; 卸载全部还原)
  useEffect(() => {
    const head = document.head
    const base = withBase ? Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/ijj.css' }) : null
    const page = Object.assign(document.createElement('link'), { rel: 'stylesheet', href })
    if (base) head.appendChild(base)
    head.appendChild(page)

    const html = document.documentElement
    const body = document.body
    html.classList.add('has-top-theme', 'has-top-qd')
    const prevBodyId = body.id
    if (isBook) {
      html.dataset.bookStyle = 'paper'
      body.classList.add('page-info')
    }
    if (isChapter) {
      // 主题变量(data-read-theme / <html style> / body 背景)由 IjjChapter 按用户设置自行管理并还原,
      // 壳只负责源站 body#body.read-v3 钩子 —— 父 effect 晚于子 effect 执行, 此处若再整体覆写
      // <html style> 会把子组件恢复的用户主题(背景/字号)清掉
      body.classList.add('read-v3')
      body.id = 'body'
    }
    return () => {
      base?.remove()
      page.remove()
      html.classList.remove('has-top-theme', 'has-top-qd')
      delete html.dataset.bookStyle
      body.classList.remove('page-info', 'read-v3')
      body.id = prevBodyId
    }
  }, [href, withBase, isBook, isChapter])

  // 离开主题时清理夜间标记(避免 data-theme 残留到后台)
  useEffect(() => () => { clearIjjNight() }, [])

  const activeCat = view.view === 'category' ? (view.cat || '') : view.view === 'home' ? '' : null
  const nav = <IjjTopNav activeCat={activeCat} />

  const core = (() => {
    switch (view.view) {
      case 'home': return <IjjHome />
      case 'book': return <IjjBook bookId={view.bookId} />
      case 'read':
        return view.chapterId ? <IjjChapter chapterId={view.chapterId} bookId={view.bookId} /> : <IjjReaderIndex bookId={view.bookId} />
      case 'category': return <IjjCategory cat={view.cat} page={view.page || 1} />
      case 'search': case 'keyword': return <IjjCategory q={view.q || view.tag} page={view.page || 1} />
      default: return <IjjHome />
    }
  })()

  // 目录页/正文页: 无搜索头与站点页脚(源站同款), 页面自带根容器。
  // 正文页只加载 ijj-read.css(.float-tools 样式在基础表), 源站正文页用自己的 a#btn 回顶部
  // (IjjChapter 已复刻), 故正文页不渲染浮动工具; 目录页走基础表 + ijj-reader.css 可渲染
  if (isReadView) {
    return (
      <>
        {nav}
        {core}
        {isChapter ? null : <IjjFloatTools />}
      </>
    )
  }
  return (
    <>
      {nav}
      <div className="wrap">
        <IjjSearchHeader initial={view.q || view.tag} />
        {core}
        <IjjFooter />
      </div>
      <IjjFloatTools />
    </>
  )
}
