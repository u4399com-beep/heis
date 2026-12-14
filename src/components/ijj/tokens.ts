// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 共享工具/常量
// 样式全部来自 public/ijj*.css(源站真实 CSS 原文, 见 scripts/build-ijj-css.ts),
// 本文件只放数据格式化与少量跨组件共享的状态(夜间模式), 不含样式值。
// ============================================================
'use client'

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { fetchCategories } from '../public/data'
import type { CategoryItem } from '../public/types'

/** 夜间模式持久化键(与源站 data-theme 机制同构: html[data-theme="dark"]) */
export const IJJ_THEME_KEY = 'ijj:theme'
const IJJ_THEME_EVENT = 'ijj:theme-change'

function applyNight(on: boolean): void {
  if (typeof document === 'undefined') return
  if (on) document.documentElement.dataset.theme = 'dark'
  else delete document.documentElement.dataset.theme
}
function readNight(): boolean {
  try { return localStorage.getItem(IJJ_THEME_KEY) === 'dark' } catch { return false }
}
function subscribeNight(cb: () => void): () => void {
  window.addEventListener('storage', cb)
  window.addEventListener(IJJ_THEME_EVENT, cb)
  return () => {
    window.removeEventListener('storage', cb)
    window.removeEventListener(IJJ_THEME_EVENT, cb)
  }
}

/** 夜间模式开关: localStorage 为唯一事实源(useSyncExternalStore, 跨标签页/组件同步),
 *  <html data-theme="dark"> 在 effect 中同步到 DOM, 源站全部暗色规则依此生效 */
export function useIjjNight(): [boolean, () => void] {
  const dark = useSyncExternalStore(subscribeNight, readNight, () => false)
  useEffect(() => { applyNight(dark) }, [dark])
  const toggle = useCallback(() => {
    try {
      if (readNight()) localStorage.setItem(IJJ_THEME_KEY, 'light')
      else localStorage.setItem(IJJ_THEME_KEY, 'dark')
    } catch { /* 隐私模式忽略 */ }
    window.dispatchEvent(new Event(IJJ_THEME_EVENT))
  }, [])
  return [dark, toggle]
}
/** 卸载主题时清理(避免 data-theme 残留到后台) */
export function clearIjjNight(): void {
  if (typeof document !== 'undefined') delete document.documentElement.dataset.theme
}

/** 字数 → 万字(源站展示的是文件大小 KB/MB, 本站以字数口径展示同一槽位) */
export function fmtWan(words?: number | null): string {
  if (!words || words <= 0) return '0字'
  if (words >= 100000000) return (words / 100000000).toFixed(2).replace(/\.?0+$/, '') + '亿字'
  if (words >= 10000) {
    const w = words / 10000
    return (w >= 1000 ? Math.round(w) : w.toFixed(1)) + '万字'
  }
  return words + '字'
}

/** 更新时间 → 相对时间(「今日」/「N小时前」/「昨天」/「MM-DD」), 与源站最新上传列表口径一致 */
export function relTime(iso?: string | null): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return ''
  const now = Date.now()
  const start = new Date(); start.setHours(0, 0, 0, 0)
  if (t >= start.getTime()) return '今日'
  const diffH = Math.floor((now - t) / 3600000)
  if (diffH < 24) return `${Math.max(1, diffH)}小时前`
  if (t >= start.getTime() - 86400000) return '昨天'
  const diffD = Math.floor(diffH / 24)
  if (diffD < 30) return `${diffD}天前`
  const d = new Date(t)
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 分类名 → 分类标签配色类(源站按频道固定配色, 本站按名称哈希稳定分配) */
const CAT_CLASSES = ['lu-c-violet', 'lu-c-rose', 'lu-c-coral', 'lu-c-blue', 'lu-c-teal', 'lu-c-amber'] as const
export function catClass(name?: string | null): string {
  const s = name || ''
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return CAT_CLASSES[h % CAT_CLASSES.length]
}

/** 「今日热搜」兜底词(站内下拉词接口无数据时使用, 取源站首页实测热词) */
export const FALLBACK_HOT_WORDS = ['NP', '兽世', '快穿', '末世', '星际', '红楼', 'be', '职业BE大师', 'cos', 'Hp']

/** 共享分类缓存(导航/搜索下拉/移动面板/分类热门共用, 同一页面会话内不重复请求) */
let catCache: Promise<CategoryItem[]> | null = null
export function loadIjjCategories(): Promise<CategoryItem[]> {
  if (!catCache) catCache = fetchCategories().catch(() => [] as CategoryItem[])
  return catCache
}
/** 分类变更(后台增删)后失效缓存 */
export function invalidateIjjCategories(): void { catCache = null }

export function useIjjCategories(): CategoryItem[] {
  const [cats, setCats] = useState<CategoryItem[]>([])
  useEffect(() => {
    let alive = true
    loadIjjCategories().then((l) => { if (alive) setCats(l) })
    return () => { alive = false }
  }, [])
  return cats
}
