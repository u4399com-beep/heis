// ============================================================
// 九霄中文网 1:1 复刻 — 站点 Chrome
// 桌面: nav.dn (sticky 主导航) + nav.dn.dn-sections (栏目导航)
// 移动: header.mh-topbar (首页) + nav.mh-bottom (底部标签栏)
// 结构/class 名与 jiuxiaozw.com 完全一致, 样式来自 public/jiuxiao.css
// ============================================================
'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Search,
  Sun,
  Moon,
  ChevronDown,
  ChevronLeft,
  Bookmark,
  MessagesSquare,
  Plus,
  House,
  Library,
  Feather,
} from 'lucide-react'
import { fetchCategories } from '../public/data'
import type { CategoryItem, SiteInfo } from '../public/types'
import { usePublic } from '../public/ctx'
import { noop } from './tokens'

const JX_THEME_KEY = 'jx:mode'

// 模块级日/夜模式 store: useSyncExternalStore 订阅, 避免 effect 里同步 setState
// (React 19 react-hooks/set-state-in-effect 规则), 且 hydration 期间用
// getServerSnapshot(false) 首帧, 挂载后自动切换到本地存储值, 无 mismatch 告警。
type JxModeListener = () => void
const jxModeListeners = new Set<JxModeListener>()
let jxModeReady = false
let jxDark = false

function jxModeInit() {
  if (jxModeReady || typeof window === 'undefined') return
  jxModeReady = true
  try {
    const saved = localStorage.getItem(JX_THEME_KEY)
    jxDark = saved ? saved === 'dark' : document.documentElement.classList.contains('dark')
  } catch {
    jxDark = false
  }
  document.documentElement.classList.toggle('dark', jxDark)
}

function jxModeSubscribe(cb: JxModeListener) {
  jxModeListeners.add(cb)
  return () => {
    jxModeListeners.delete(cb)
  }
}

function jxModeSnapshot(): boolean {
  jxModeInit()
  return jxDark
}

function jxModeSet(next: boolean) {
  jxDark = next
  jxModeReady = true
  document.documentElement.classList.toggle('dark', next)
  try {
    localStorage.setItem(JX_THEME_KEY, next ? 'dark' : 'light')
  } catch {
    /* 隐私模式忽略 */
  }
  jxModeListeners.forEach((l) => l())
}

/** 日/夜模式切换 (site-theme-toggle, .dark 挂 html) */
export function useJxTheme(): [boolean, () => void] {
  const dark = useSyncExternalStore(
    jxModeSubscribe,
    jxModeSnapshot,
    () => false, // server snapshot: 永远 light, 与 SSR 首帧一致
  )
  return [dark, () => jxModeSet(!jxDark)]
}

/** 访客头像 (user-avatar, data-avatar-color=sage 与源站一致) */
export function JxGuestAvatar() {
  return (
    <span
      data-avatar-color="sage"
      className="user-avatar"
      role="img"
      aria-label="訪客頭像"
      style={{ ['--avatar-background' as string]: '#e2ecda', ['--avatar-foreground' as string]: '#466431', ['--avatar-border' as string]: '#c7d8b8' }}
    >
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-user-round" aria-hidden="true">
        <circle cx="12" cy="8" r="5" /><path d="M20 21a8 8 0 0 0-16 0" />
      </svg>
    </span>
  )
}

interface SearchBoxProps {
  variant: 'navbar' | 'home'
  onSearch?: (q: string) => void
}

/** book-search 搜索框 (book-search--navbar / book-search--home 两种变体) */
export function JxSearchBox({ variant, onSearch }: SearchBoxProps) {
  const [q, setQ] = useState('')
  const { navigate } = usePublic()
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const kw = q.trim()
    if (!kw) return
    if (onSearch) onSearch(kw)
    else navigate({ view: 'search', q: kw })
  }
  return (
    <form role="search" autoComplete="off" className={`book-search book-search--${variant}`} onSubmit={submit}>
      <div className="book-search-field">
        <Search width={19} height={19} strokeWidth={2} aria-hidden className="lucide lucide-search" />
        <input
          type="search"
          aria-label="搜索書名或作者"
          aria-autocomplete="list"
          placeholder="搜索書名、作者"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          maxLength={100}
          name="q"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
    </form>
  )
}

/** 桌面主导航: nav.dn.hidden.md:block.sticky (logo + 搜索 + 夜间 + 書架/登錄/註冊) */
export function JxDesktopNav() {
  const { site, navigate } = usePublic()
  const [dark, toggleTheme] = useJxTheme()
  const brand = site?.name || '九霄中文網'
  return (
    <nav data-site-chrome="true" data-sections="joined" aria-label="桌面導航" className="dn hidden md:block sticky top-0 z-50">
      <div className="dn-in">
        <div className="dn-start">
          <a className="dn-back" hidden aria-label="返回首頁" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>
            <ChevronLeft size={24} strokeWidth={2} aria-hidden />
          </a>
          <a className="dn-brand" href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>
            { }
            <img alt="Logo" width={30} height={30} src="/logo.svg" />
            <span className="dn-name">{brand}</span>
          </a>
        </div>
        <JxSearchBox variant="navbar" />
        <div className="dn-right">
          <button type="button" className="site-theme-toggle" aria-label={dark ? '當前夜間模式，切換到日間模式' : '當前日間模式，切換到夜間模式'} title={dark ? '當前夜間模式，切換到日間模式' : '當前日間模式，切換到夜間模式'} aria-pressed={dark} onClick={toggleTheme}>
            {dark ? (
              <Moon size={21} strokeWidth={2} aria-hidden className="site-theme-moon" />
            ) : (
              <Sun size={21} strokeWidth={2} aria-hidden className="site-theme-sun" />
            )}
          </button>
          <div className="dn-cap">
            <a className="dn-seg dn-shelf" href="/" onClick={noop}>
              <Bookmark size={18} strokeWidth={2} aria-hidden />
              書架
            </a>
            <div className="dn-group desktop-guest-pending">
              <span className="dn-seg dn-auth">
                <a className="dn-guest" aria-label="我的修為" href="/" onClick={noop}>
                  <JxGuestAvatar />
                </a>
                <a href="/" onClick={noop}>登錄</a>
                <span aria-hidden="true">/</span>
                <a href="/" onClick={noop}>註冊</a>
              </span>
            </div>
          </div>
        </div>
      </div>
    </nav>
  )
}

/** 桌面栏目导航: 首頁/排行/書單/分類(下拉)/完本/新書/論壇 */
export function JxSectionsNav() {
  const { navigate } = usePublic()
  const [cats, setCats] = useState<CategoryItem[]>([])
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    fetchCategories().then((list) => { if (alive) setCats(list.slice(0, 18)) }).catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const go = (p: Parameters<ReturnType<typeof usePublic>['navigate']>[0]) => (e: React.MouseEvent) => {
    e.preventDefault()
    setOpen(false)
    navigate(p)
  }

  return (
    <nav data-site-sections="true" aria-label="欄目" className="dn dn-sections hidden md:block">
      <div className="dn-sections-in">
        <a aria-current="page" href="/" onClick={go({ view: 'home' })}>首頁</a>
        <a href="/" onClick={go({ view: 'category', cat: '' })}>排行</a>
        <a href="/" onClick={go({ view: 'category', cat: '' })}>書單</a>
        <span className="dn-sections-rule" aria-hidden="true" />
        <div className="dn-categories" ref={wrapRef}>
          <button type="button" className="dn-minor" aria-expanded={open} aria-controls="dn-category-menu" onClick={() => setOpen((v) => !v)}>
            分類
            <ChevronDown size={16} strokeWidth={2} aria-hidden />
          </button>
          <div id="dn-category-menu" className="dn-category-menu" hidden={!open}>
            {cats.map((c) => (
              <a key={c.id} href="/" onClick={go({ view: 'category', cat: c.name })}>{c.name}</a>
            ))}
          </div>
        </div>
        <a className="dn-minor" href="/" onClick={go({ view: 'category', cat: '', page: 1 })}>完本</a>
        <a className="dn-minor" href="/" onClick={go({ view: 'category', cat: '' })}>新書</a>
        <a className="dn-minor" href="/" onClick={noop}>論壇</a>
      </div>
    </nav>
  )
}

/** 移动首页顶栏: header.mh-topbar (logo + 搜索 + 夜间 + 账户) */
export function JxMobileTopbar() {
  const { site, navigate } = usePublic()
  const [dark, toggleTheme] = useJxTheme()
  return (
    <header className="mh-topbar" data-header-section="home">
      <a className="mh-logo" aria-label={`${site?.name || '九霄中文網'}首頁`} href="/" onClick={(e) => { e.preventDefault(); navigate({ view: 'home' }) }}>
        { }
        <img alt={site?.name || '九霄中文網'} width={40} height={40} src="/logo.svg" />
      </a>
      <JxSearchBox variant="home" />
      <div className="site-account-actions">
        <button type="button" className="site-theme-toggle" aria-label={dark ? '當前夜間模式，切換到日間模式' : '當前日間模式，切換到夜間模式'} title={dark ? '當前夜間模式，切換到日間模式' : '當前日間模式，切換到夜間模式'} aria-pressed={dark} onClick={toggleTheme}>
          {dark ? (
            <Moon size={21} strokeWidth={2} aria-hidden className="site-theme-moon" />
          ) : (
            <Sun size={21} strokeWidth={2} aria-hidden className="site-theme-sun" />
          )}
        </button>
        <a className="mobile-account-link" aria-label="個人中心" href="/" onClick={noop}>
          <span className="user-avatar account-avatar-pending mobile-account-initial" role="img" aria-label="賬戶頭像">
            <JxGuestAvatar />
          </span>
        </a>
      </div>
    </header>
  )
}

/** 移动底部标签栏: nav.mh-bottom (書架/精選/論壇/創作) — 仅首页 */
export function JxMobileBottomNav() {
  const [createOpen, setCreateOpen] = useState(false)
  return (
    <nav className="mh-bottom" aria-label="移動端主導航">
      <a data-section="library" href="/" onClick={noop}>
        <span className="mh-nav-icon">
          <Library size={22} strokeWidth={2} aria-hidden />
        </span>
        <span>書架</span>
      </a>
      <a data-section="home" aria-current="page" href="/" onClick={(e) => e.preventDefault()}>
        <House size={22} strokeWidth={2} aria-hidden />
        <span>精選</span>
      </a>
      <a data-section="forum" href="/" onClick={noop}>
        <MessagesSquare size={22} strokeWidth={2} aria-hidden />
        <span>論壇</span>
      </a>
      <button type="button" className="mh-create" aria-label="創作" aria-haspopup="dialog" aria-expanded={createOpen} onClick={() => setCreateOpen((v) => !v)}>
        <Feather size={22} strokeWidth={2} aria-hidden />
        <span>創作</span>
      </button>
      {createOpen && (
        <div className="mh-create-pop" role="dialog" aria-label="創作" onClick={() => setCreateOpen(false)}>
          <button type="button" onClick={(e) => { e.stopPropagation(); setCreateOpen(false) }}>
            <Plus size={16} aria-hidden /> 創作功能即將開放
          </button>
        </div>
      )}
    </nav>
  )
}

/** SiteInfo 类型 re-export (避免旧 import 路径破坏) */
export type { SiteInfo }
