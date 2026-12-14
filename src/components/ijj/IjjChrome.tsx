// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 页面外壳部件
// 结构/class 名与源站实测 HTML 完全一致(scripts/ijjxsxzw-snapshot/home/home_outline.txt),
// 样式来自 public/ijj.css(源站 style.css + Common.css 原文)。
//   IjjTopNav       固定顶栏(div.top-float): 移动端工具 + 分类导航 + 夜间切换 + 登录注册
//                   + 移动端分类面板(#mobileNavPanel, .top-float.mobile-open 展开)
//   IjjSearchHeader 搜索条(header.top): 两下拉 + 关键词 + 搜索全站 + 「今日热搜」
//   IjjFloatTools   右下浮动工具(夜间 / 回顶部)
// 链接全部走站内 navigate(伪静态地址按站点风格生成), href 仅作语义/中键兜底。
// ============================================================
'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePublic, viewToUrl, siteParamFor } from '../public/ctx'
import { fetchSuggestTags } from '../public/data'
import { FALLBACK_HOT_WORDS, useIjjCategories, useIjjNight } from './tokens'

const NAV_MAX = 18

/** 分类链接地址(站内导航口径; 伪静态风格自动按站点生成 /category/xx.html 等) */
function useNavUrls() {
  const { site, sites } = usePublic()
  const sp = siteParamFor(sites, site)
  const style = site.pseudoStatic
  const cat = useCallback((name: string) => viewToUrl({ view: 'category', cat: name }, sp, style), [sp, style])
  const home = useCallback(() => viewToUrl({ view: 'home' }, sp, style), [sp, style])
  return { cat, home }
}

export function IjjTopNav({ activeCat }: { activeCat?: string | null }) {
  const { navigate } = usePublic()
  const cats = useIjjCategories()
  const urls = useNavUrls()
  const [open, setOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [dark, toggleNight] = useIjjNight()

  // 视图切换时由 IjjLayout 以 key 重挂载本组件, 面板/下拉状态随之复位(不在 effect 里 setState)

  const go = (p: Parameters<typeof navigate>[0]) => (e: React.MouseEvent) => {
    e.preventDefault()
    navigate(p)
  }
  const shown = cats.slice(0, NAV_MAX)
  const more = cats.slice(NAV_MAX)

  return (
    <div className={`top-float nav-ready${open ? ' mobile-open' : ''}`}>
      <div className="top-float-inner">
        <div className="mobile-nav-tools">
          <button type="button" className="mobile-nav-back" title="返回上一页" aria-label="返回上一页" onClick={() => window.history.back()}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"></path></svg>
          </button>
          <a className="mobile-nav-home" href={urls.home()} title="返回首页" aria-label="返回首页" onClick={go({ view: 'home' })}>
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5"></path><path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5"></path></svg>
          </a>
          <button type="button" className="mobile-nav-menu" aria-expanded={open} aria-controls="mobileNavPanel" onClick={() => setOpen((v) => !v)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16"></path></svg>
            <span>分类</span>
          </button>
        </div>
        <nav className="top-float-nav" aria-label="分类导航">
          <a href={urls.home()} className={!activeCat ? 'active' : undefined} onClick={go({ view: 'home' })}>首页</a>
          {shown.map((c) => (
            <a key={c.id} href={urls.cat(c.name)} className={activeCat === c.name ? 'active' : undefined} onClick={go({ view: 'category', cat: c.name })}>{c.name}</a>
          ))}
          {more.length > 0 && (
            <span className={`nav-more-wrap${moreOpen ? ' open' : ''}`}>
              <button type="button" className="nav-more-btn" aria-expanded={moreOpen} aria-haspopup="true" onClick={() => setMoreOpen((v) => !v)}>更多 ▾</button>
              <div className="nav-more-menu" role="menu">
                {more.map((c) => (
                  <a key={c.id} href={urls.cat(c.name)} role="menuitem" className={activeCat === c.name ? 'active' : undefined} onClick={(e) => { e.preventDefault(); setMoreOpen(false); navigate({ view: 'category', cat: c.name }) }}>{c.name}</a>
                ))}
              </div>
            </span>
          )}
        </nav>
        <div className="top-mobile-tools">
          <button type="button" className={`top-theme-btn${dark ? ' is-dark' : ''}`} aria-label="切换夜间模式" title="切换夜间模式" onClick={toggleNight}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>
          </button>
        </div>
        <div className="top-float-auth">
          <a href="#" onClick={(e) => e.preventDefault()}>登录</a>
          <a href="#" onClick={(e) => e.preventDefault()}>注册</a>
        </div>
      </div>
      <div className="mobile-nav-backdrop" onClick={() => setOpen(false)} aria-hidden="true"></div>
      <div className="mobile-nav-panel" id="mobileNavPanel">
        <div className="mnav-head">
          <span>全部分类</span>
          <a className="mnav-home" href={urls.home()} onClick={(e) => { e.preventDefault(); setOpen(false); navigate({ view: 'home' }) }}>首页 ›</a>
        </div>
        <div className="mnav-body">
          <div className="mnav-grp">
            <div className="mnav-grp-hd"><span className="mnav-bar"></span>全站分类</div>
            <div className="mnav-grid-4">
              {cats.map((c) => (
                <a key={c.id} className="mnav-pill" href={urls.cat(c.name)} onClick={(e) => { e.preventDefault(); setOpen(false); navigate({ view: 'category', cat: c.name }) }}>{c.name}</a>
              ))}
            </div>
          </div>
        </div>
        <div className="mnav-foot">
          <a className="mnav-login" href="#" onClick={(e) => e.preventDefault()}>会员登录</a>
          <a className="mnav-reg" href="#" onClick={(e) => e.preventDefault()}>免费注册</a>
        </div>
      </div>
    </div>
  )
}

/** header.top: 搜索表单 + 今日热搜(站内下拉词接口, 无数据回退源站首页实测热词) */
export function IjjSearchHeader({ initial }: { initial?: string }) {
  const { navigate } = usePublic()
  const cats = useIjjCategories()
  const [q, setQ] = useState(initial || '')
  const [scope, setScope] = useState('0')
  const [hot, setHot] = useState<string[]>(FALLBACK_HOT_WORDS)
  useEffect(() => {
    let alive = true
    fetchSuggestTags().then((e) => { if (alive && e?.tags?.length) setHot(e.tags.slice(0, 10)) }).catch(() => {})
    return () => { alive = false }
  }, [])
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const kw = q.trim()
    if (kw) navigate({ view: 'search', q: kw })
    else if (scope !== '0') navigate({ view: 'category', cat: scope })
  }
  return (
    <header className="top">
      <form className="search" onSubmit={submit} autoComplete="off" role="search">
        <div className="search-sel">
          <select name="classid" aria-label="选择类别" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="0">类别不限</option>
            {cats.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
        </div>
        <div className="search-sel">
          <select name="show" aria-label="搜索范围" defaultValue="title">
            <option value="title">书名作者</option>
            <option value="intro">文案简介</option>
          </select>
        </div>
        <div className="search-suggest-wrap">
          <input type="text" name="keyboard" id="searchKeyword" placeholder="请输入关键字" autoComplete="off" defaultValue={initial || ''} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit() } }} onChange={(e) => setQ(e.target.value)} />
          <div className="search-suggest" id="searchSuggest"></div>
        </div>
        <button type="submit">搜索全站</button>
      </form>
      <div className="search-history">
        <span style={{ fontSize: '12px', color: '#6b7280', alignSelf: 'center', marginRight: '2px' }}>今日热搜</span>
        {hot.map((w) => (
          <a key={w} href="#" onClick={(e) => { e.preventDefault(); navigate({ view: 'search', q: w }) }}>{w}</a>
        ))}
      </div>
    </header>
  )
}

/** 右下浮动工具: 夜间 / 回顶部(桌面显示; 源站移动端隐藏夜间按钮, 由顶栏图标替代) */
export function IjjFloatTools() {
  const [dark, toggleNight] = useIjjNight()
  const [showTop, setShowTop] = useState(false)
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 300)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <div className="float-tools">
      <button type="button" className="theme-toggle-btn" onClick={toggleNight}>{dark ? '白天' : '夜间'}</button>
      {/* 回顶部按需出现(源站: 滚动后才显示, 避免首屏遮挡) */}
      {showTop && (
        <button type="button" id="toolTop" aria-label="回顶部" title="回顶部" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
          <span className="ft-txt">回顶部</span>
          <svg className="ft-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"></path></svg>
        </button>
      )}
    </div>
  )
}
