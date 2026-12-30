// ============================================================
// 阅读视图 — 多布局编排器
// - 数据获取 / 字号·夜间·行距·阅读宽度偏好持久化 / SEO 保持不变
// - 布局形态按 theme.read.layout 分发三种阅读原型:
//     classic 典书版(仿 guichuideng) / immersive 沉浸暗色(仿 uaa) / paginated 分页横滑
// - 主题缺 read 配置时经 readOf() 回退缺省值, 向后兼容
// - 书签自动保存 + 续读 toast (localStorage, 隐私模式 try/catch 兜底)
// - 键盘快捷键: ← 上一章 / → 下一章 (输入框聚焦 / paginated 布局跳过)
// - 行高/阅读宽度用户可调 (Task 8-B 落地 5-C 备注):
//     localStorage `heis:read:prefs` = { lineHeight, measure, fontSize? }, 缺省 { 1.8, 820 }
// - 字号/行距/宽度 3 档阅读预设 (Task 13-A 新功能):
//     紧凑 / 标准 / 舒适, 点击同步设置三参数 + 高亮当前匹配档
// - 自动夜间模式按时切换 (Task 18-A 新功能):
//     localStorage `heis:auto-night` = { enabled, startHour, endHour }
//     开启后, 进入阅读页 + 每 5 分钟复查时, 若本地时间落在 [startHour, endHour) 区间
//     自动 setNight(true); 手动切换仍可临时覆盖, 下个 interval tick 在区间内会再次应用
// - 阅读时长统计 (Task 23-A 新功能):
//     localStorage `heis:read-time:<bookId>` 按书累加秒数; 30s setInterval tick,
//     隐藏 tab 不计时(document.visibilityState 暂停), unmount 时按真实间隔 flush。
//     右下角小角标显示 "已读 X 分钟" (≥60min 显示 "X 小时 Y 分钟")
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { Clock, Languages } from 'lucide-react'
import { fetchChapter } from './data'
import type { ChapterData } from './types'
import { usePublic, viewToUrl, isSiteImplicit } from './ctx'
import { formatWords, statusLabel, useSiteSEO, siteVars, seoTitle, seoDesc } from './seo'
import { ErrorState, ChapterStatusNotice } from './bits'
import { readOf } from '@/lib/crawl/themes'
import { ReadClassic } from './read-layouts/ReadClassic'
import { ReadImmersive } from './read-layouts/ReadImmersive'
import { ReadPaginated } from './read-layouts/ReadPaginated'
import { ReadPili } from './read-layouts/ReadPili'
import { DEFAULT_READ_LINE_HEIGHT, DEFAULT_READ_MEASURE } from './read-layouts/shared'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'

const READER_FONT_KEY = 'public_reader_fontSize'
const READER_NIGHT_KEY = 'public_reader_night'
const READER_PREFS_KEY = 'heis:read:prefs'
const READER_LANG_KEY = 'heis:read:lang'
const AUTO_NIGHT_KEY = 'heis:auto-night'
const AUTO_NIGHT_INTERVAL_MS = 5 * 60 * 1000 // 5 分钟复查一次, 长会话跨过 19:00 自动切换
const bookmarkKey = (bookId: string) => `heis:bookmark:${bookId}`
// 阅读时长统计 (Task 23-A): localStorage 累计秒数, 按书 ID 分桶
const readTimeKey = (bookId: string) => `heis:read-time:${bookId}`
const READ_TIME_TICK_MS = 30 * 1000 // 30s 一次 tick, 避免高频写 localStorage

/** 阅读时长格式化: <60min → "X 分钟", ≥60min → "X 小时 Y 分钟" */
function formatReadTime(sec: number): string {
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分钟`
  return `${Math.floor(min / 60)} 小时 ${min % 60} 分钟`
}

/** 阅读预设 (Task 13-A 新功能): 字号 / 行距 / 宽度 三参数一档, 点击同步设置 */
interface ReadPreset {
  id: 'compact' | 'standard' | 'comfortable'
  name: string
  fontSize: number
  lineHeight: number
  measure: number
}

const READ_PRESETS: ReadPreset[] = [
  { id: 'compact', name: '紧凑', fontSize: 14, lineHeight: 1.5, measure: 700 },
  { id: 'standard', name: '标准', fontSize: 18, lineHeight: 1.8, measure: 820 },
  { id: 'comfortable', name: '舒适', fontSize: 20, lineHeight: 2.1, measure: 960 },
]

// ---------- 阅读进度自动保存 (Task 12-A 新功能) ----------
// 按书 + 章节维度在 localStorage 持久化 window.scrollY, 重新进入同章节自动滚回上次位置。
// LRU: 每书最多保留 50 个章节进度, 超过按 ts 淘汰最老; 隐私模式/配额满静默降级。
const SCROLL_KEY_PREFIX = 'heis:scroll:'
const SCROLL_SAVE_DELAY = 500
const SCROLL_MAX_PER_BOOK = 50

type ScrollStore = Record<string, { pos: number; ts: number }>

function readScroll(bookId: string, chapterId: string): number | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(`${SCROLL_KEY_PREFIX}${bookId}`)
    if (!raw) return null
    const store = JSON.parse(raw) as ScrollStore
    if (!store || typeof store !== 'object') return null
    const e = store[chapterId]
    return e && typeof e.pos === 'number' && e.pos > 0 ? e.pos : null
  } catch {
    return null
  }
}

function writeScroll(bookId: string, chapterId: string, pos: number): void {
  if (typeof window === 'undefined') return
  try {
    const key = `${SCROLL_KEY_PREFIX}${bookId}`
    let store: ScrollStore = {}
    try {
      const raw = window.localStorage.getItem(key)
      if (raw) store = JSON.parse(raw) as ScrollStore
      if (!store || typeof store !== 'object') store = {}
    } catch {
      store = {}
    }
    store[chapterId] = { pos, ts: Date.now() }
    // LRU: 超过单书上限时按 ts 淘汰最老的章节进度(万章书的防 localStorage 涨爆)
    const entries = Object.entries(store)
    if (entries.length > SCROLL_MAX_PER_BOOK) {
      entries.sort((a, b) => b[1].ts - a[1].ts)
      const trimmed: ScrollStore = {}
      for (let i = 0; i < SCROLL_MAX_PER_BOOK; i++) trimmed[entries[i][0]] = entries[i][1]
      store = trimmed
    }
    window.localStorage.setItem(key, JSON.stringify(store))
  } catch {
    /* 隐私模式 / 配额满 → 静默 */
  }
}

interface BookmarkEntry {
  chapterId: string
  chapterTitle: string
  savedAt: number
}

/** 用户可调阅读偏好 (行高 + 阅读宽度 + 字号预设); Task 8-B + 13-A */
interface ReadPrefs {
  lineHeight: number
  measure: number
  /** 字号 (Task 13-A 扩展): 可选, 兼容已有 localStorage 缺 fontSize 的旧数据 */
  fontSize?: number
}

/**
 * 本会话内已检查过书签的书 ID 集合。
 * ReadView 由 PublicSite 用 `key={read-${chapterId}}` 挂载, 每次换章都会卸载重挂,
 * 组件内 ref/state 无法跨章存活 —— 用模块级 Set 记录"本 tab 已弹过续读 toast 的书",
 * 避免同书内 prev/next 换章时反复弹"上次阅读到"(只有从外部进入一本书才提示)。
 * 模块级状态在 'use client' 组件里按 tab 隔离(SSR 不触发 effect, Set 永空)。
 */
const checkedBooks = new Set<string>()

function readStoredFontSize(): number {
  if (typeof window === 'undefined') return 17
  try {
    const n = Number(window.localStorage.getItem(READER_FONT_KEY))
    return Number.isFinite(n) && n >= 14 && n <= 24 ? n : 17
  } catch {
    return 17
  }
}

function readStoredNight(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(READER_NIGHT_KEY) === '1'
  } catch {
    return false
  }
}

// ---------- 自动夜间模式按时切换 (Task 18-A 新功能) ----------
// 用户可配置时间区间 (startHour..endHour), 命中区间自动 setNight(true)。
// 持久化到 localStorage `heis:auto-night`, 缺省 { enabled: false, startHour: 19, endHour: 6 }。
// 与 runner.ts 的 off-peak 调度同款跨午夜区间判定逻辑 (start > end 即视为跨午夜)。
interface AutoNightConfig {
  enabled: boolean
  startHour: number
  endHour: number
}

const DEFAULT_AUTO_NIGHT: AutoNightConfig = { enabled: false, startHour: 19, endHour: 6 }

/** 3 个常见时间预设 (19-6 傍晚-清晨 / 20-7 略晚 / 22-8 深夜); 用户也可后续自定义 */
const AUTO_NIGHT_PRESETS: Array<{ label: string; startHour: number; endHour: number }> = [
  { label: '19-6', startHour: 19, endHour: 6 },
  { label: '20-7', startHour: 20, endHour: 7 },
  { label: '22-8', startHour: 22, endHour: 8 },
]

/** SSR-safe 读取自动夜间配置: 隐私模式/脏 JSON/缺字段一律回退默认 */
function readStoredAutoNight(): AutoNightConfig {
  if (typeof window === 'undefined') return DEFAULT_AUTO_NIGHT
  try {
    const raw = window.localStorage.getItem(AUTO_NIGHT_KEY)
    if (!raw) return DEFAULT_AUTO_NIGHT
    const p = JSON.parse(raw) as Partial<AutoNightConfig>
    if (!p || typeof p !== 'object') return DEFAULT_AUTO_NIGHT
    const enabled = p.enabled === true
    const startHour = typeof p.startHour === 'number' && Number.isFinite(p.startHour) && p.startHour >= 0 && p.startHour < 24
      ? Math.floor(p.startHour)
      : DEFAULT_AUTO_NIGHT.startHour
    const endHour = typeof p.endHour === 'number' && Number.isFinite(p.endHour) && p.endHour >= 0 && p.endHour < 24
      ? Math.floor(p.endHour)
      : DEFAULT_AUTO_NIGHT.endHour
    return { enabled, startHour, endHour }
  } catch {
    return DEFAULT_AUTO_NIGHT
  }
}

/** 判定当前小时是否落在 [start, end) 区间 (跨午夜: start > end 时 hour>=start OR hour<end 命中) */
function inNightRange(hour: number, start: number, end: number): boolean {
  if (start === end) return false // 零长度区间视为永不命中
  if (start > end) return hour >= start || hour < end
  return hour >= start && hour < end
}

/**
 * 读取用户阅读偏好 (行高 + 阅读宽度 + 字号预设); Task 8-B + 13-A。
 * SSR 侧返回缺省值, 前台客户端渲染无 hydration 冲突。
 * 异常 (隐私模式 / 配额满 / JSON 解析失败) 一律回退缺省。
 * fontSize 可选: 旧 localStorage 无该字段时省略, 由调用方在加载完毕后同步写入。
 */
function readStoredPrefs(): ReadPrefs {
  if (typeof window === 'undefined') return { lineHeight: DEFAULT_READ_LINE_HEIGHT, measure: DEFAULT_READ_MEASURE }
  try {
    const raw = window.localStorage.getItem(READER_PREFS_KEY)
    if (!raw) return { lineHeight: DEFAULT_READ_LINE_HEIGHT, measure: DEFAULT_READ_MEASURE }
    const p = JSON.parse(raw) as Partial<ReadPrefs>
    const lh = typeof p.lineHeight === 'number' && p.lineHeight >= 1 && p.lineHeight <= 3 ? p.lineHeight : DEFAULT_READ_LINE_HEIGHT
    const measure = typeof p.measure === 'number' && p.measure >= 400 && p.measure <= 1400 ? p.measure : DEFAULT_READ_MEASURE
    const fontSize = typeof p.fontSize === 'number' && p.fontSize >= 14 && p.fontSize <= 24 ? p.fontSize : undefined
    return fontSize === undefined ? { lineHeight: lh, measure } : { lineHeight: lh, measure, fontSize }
  } catch {
    return { lineHeight: DEFAULT_READ_LINE_HEIGHT, measure: DEFAULT_READ_MEASURE }
  }
}

function readBookmark(bookId: string): BookmarkEntry | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(bookmarkKey(bookId))
    if (!raw) return null
    const b = JSON.parse(raw) as Partial<BookmarkEntry>
    if (!b || typeof b.chapterId !== 'string' || typeof b.chapterTitle !== 'string') return null
    return { chapterId: b.chapterId, chapterTitle: b.chapterTitle, savedAt: typeof b.savedAt === 'number' ? b.savedAt : Date.now() }
  } catch {
    return null
  }
}

function writeBookmark(bookId: string, entry: BookmarkEntry): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(bookmarkKey(bookId), JSON.stringify(entry))
  } catch {
    /* 隐私模式 / 配额满 → 静默 */
  }
}

export function ReadView({ chapterId }: { chapterId?: string }) {
  const { site, theme, navigate, sites } = usePublic()
  const [data, setData] = useState<ChapterData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // 字号/夜间模式持久化到 localStorage（SSR 侧返回默认值，前台视图均为客户端渲染，无 hydration 冲突）
  const [fontSize, setFontSize] = useState(readStoredFontSize)
  const [night, setNight] = useState(readStoredNight)
  // 语言切换 (简/繁/EN): 繁体即时 OpenCC 转换, EN 查翻译缓存。
  // 缺省语种 = 用户本地偏好 || 站点预设语种(site.lang, 站群系统可配) || 简体
  const [lang, setLang] = useState<string>(() => {
    if (typeof window === 'undefined') return 'zh-CN'
    return window.localStorage.getItem(READER_LANG_KEY) || site.lang || 'zh-CN'
  })
  // 行高/阅读宽度用户偏好持久化 (Task 8-B); 同款 SSR-safe localStorage 模式
  const [readPrefs, setReadPrefs] = useState<ReadPrefs>(readStoredPrefs)
  // 自动夜间模式按时切换配置 (Task 18-A): localStorage `heis:auto-night`
  const [autoNight, setAutoNight] = useState<AutoNightConfig>(readStoredAutoNight)
  // 阅读时长统计 (Task 23-A): 按书累加秒数, 仅当 >0 时右下角小角标显示
  // SSR 侧初始 0, mount 时从 localStorage 读取后 setState(客户端渲染无 hydration 冲突)
  const [readTime, setReadTime] = useState(0)
  const [prevCh, setPrevCh] = useState(chapterId)
  // 书签续读 toast: 从外部进入一本书且当前章节 != 上次保存章节时, 顶部浮现"上次阅读到: X [继续阅读]"
  const [resumeToast, setResumeToast] = useState<{ id: string; title: string } | null>(null)
  // 已检查过书签的书 ID (本 mount 周期, 配合模块级 checkedBooks 跨 mount 去重)
  // 与既有 prevCh 同款"render 期 setState"模式, 避免 effect 内 setState 触发 react-hooks/set-state-in-effect
  const [checkedBookId, setCheckedBookId] = useState<string | null>(null)
  if (prevCh !== chapterId) {
    setPrevCh(chapterId)
    setData(null)
    setError('')
    setLoading(!!chapterId)
  }

  // 书签检查(render 期, data 换书时触发): 若本会话首次进入这本书则读旧书签按需弹 toast, 标记已检查。
  // 模块级 checkedBooks 跨 mount 存活, 同书换章(remount)时 has() 命中跳过 → 不重复弹。
  if (data && checkedBookId !== data.book.id) {
    setCheckedBookId(data.book.id)
    if (!checkedBooks.has(data.book.id)) {
      checkedBooks.add(data.book.id)
      const saved = readBookmark(data.book.id)
      if (saved && saved.chapterId !== data.chapter.id) {
        setResumeToast({ id: saved.chapterId, title: saved.chapterTitle })
      }
    }
  }

  useEffect(() => {
    if (!chapterId) return
    let alive = true
    fetchChapter(chapterId, lang)
      .then((d) => {
        if (!alive) return
        setData(d)
        setLoading(false)
      })
      .catch((e: Error) => {
        if (!alive) return
        setError(e.message)
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [chapterId, lang])

  // 书签保存(纯外部写入, 无 setState): data 变化即把当前章节写回 localStorage, 下次进同书可续读
  useEffect(() => {
    if (!data) return
    writeBookmark(data.book.id, { chapterId: data.chapter.id, chapterTitle: data.chapter.title, savedAt: Date.now() })
  }, [data])

  // 阅读进度恢复(Task 12-A 新功能): 章节内容加载完毕后, 若该章节有已保存的滚动位置, 延迟
  // 100ms 等内容渲染完再 scrollTo(否则图片/异步内容未撑开高度, scrollTo 立即跳无效)。
  // 依赖 bookId+chapterId 而非整个 data 对象 — 同章节内 data 变化(如 revalidate)不重滚。
  const restoreBookId = data?.book.id
  const restoreChapterId = data?.chapter.id
  useEffect(() => {
    if (!restoreBookId || !restoreChapterId) return
    const saved = readScroll(restoreBookId, restoreChapterId)
    if (!saved || saved <= 0) return
    const t = setTimeout(() => {
      // 用 scrollTo(0, pos) 而非 {behavior:'instant'} 形态: 后者 lib.dom 类型在旧 TS
      // 版本未含 'instant' 字面量, 且 behavior 默认即 instant, 等价且兼容更广。
      try { window.scrollTo(0, saved) } catch { /* 极端窗口已销毁 */ }
    }, 100)
    return () => clearTimeout(t)
  }, [restoreBookId, restoreChapterId])

  // 滚动位置防抖保存(Task 12-A 新功能): 用户滚动停止 500ms 后写入 localStorage。
  // passive: true 避免阻塞滚动; 切章时 cleanup 取消 timer + 移除监听。
  useEffect(() => {
    if (!restoreBookId || !restoreChapterId) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        try { writeScroll(restoreBookId, restoreChapterId, window.scrollY) } catch { /* 静默 */ }
      }, SCROLL_SAVE_DELAY)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('scroll', onScroll)
    }
  }, [restoreBookId, restoreChapterId])

  // 键盘快捷键: ← 上一章 / → 下一章
  // - 输入框/文本域/可编辑区域聚焦时不触发(避免影响搜索/评论)
  // - paginated 布局用 ←/→ 翻页(stage 内 onKeyDown 已 preventDefault 但未 stopPropagation),
  //   这里检测目标是否在 .read-layout-paginated 内, 是则让位给页内翻页
  // - 修饰键(Alt/Ctrl/Meta/Shift)按下时不触发(留给浏览器/组合键)
  useEffect(() => {
    if (!data) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target
      if (!(t instanceof HTMLElement)) return
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (t.closest('.read-layout-paginated')) return
      if (e.key === 'ArrowLeft' && data.prev) {
        e.preventDefault()
        navigate({ view: 'read', chapterId: data.prev.id })
      } else if (e.key === 'ArrowRight' && data.next) {
        e.preventDefault()
        navigate({ view: 'read', chapterId: data.next.id })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [data, navigate])

  // 设置持久化
  useEffect(() => {
    try {
      window.localStorage.setItem(READER_FONT_KEY, String(fontSize))
    } catch {
      /* 隐私模式等场景忽略 */
    }
  }, [fontSize])
  useEffect(() => {
    try {
      window.localStorage.setItem(READER_NIGHT_KEY, night ? '1' : '0')
    } catch {
      /* 隐私模式等场景忽略 */
    }
  }, [night])

  // 语言偏好持久化(简/繁/EN)
  useEffect(() => {
    try {
      window.localStorage.setItem(READER_LANG_KEY, lang)
    } catch {
      /* 隐私模式等场景忽略 */
    }
  }, [lang])

  // 行高/阅读宽度偏好持久化 (Task 8-B + 13-A: readPrefs 现可包含 fontSize 预设镜像,
  // 与独立的 READER_FONT_KEY 双写以保持旧前端读取路径不破坏)
  useEffect(() => {
    try {
      window.localStorage.setItem(READER_PREFS_KEY, JSON.stringify(readPrefs))
    } catch {
      /* 隐私模式 / 配额满 → 静默 */
    }
  }, [readPrefs])

  // 自动夜间配置持久化 (Task 18-A): localStorage `heis:auto-night`
  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_NIGHT_KEY, JSON.stringify(autoNight))
    } catch {
      /* 隐私模式 / 配额满 → 静默 */
    }
  }, [autoNight])

  // 自动夜间模式按时切换 (Task 18-A): 挂载时立即检查 + 每 5 分钟 setInterval 复查
  // 命中区间即 setNight(true) (不强制 setNight(false) —— 区间外保留用户手动选择)。
  // 用户手动 toggle 后下个 interval tick 在区间内会再次自动应用 (按需求: 间隔重新应用)。
  // 自动检查在用户手动 toggle 之前完成 mount 时的初始判定 —— 与既有 night state 互不冲突。
  useEffect(() => {
    if (!autoNight.enabled) return
    const check = () => {
      const h = new Date().getHours()
      if (inNightRange(h, autoNight.startHour, autoNight.endHour)) {
        setNight(true)
      }
    }
    check()
    const id = window.setInterval(check, AUTO_NIGHT_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [autoNight])

  // 阅读时长统计 (Task 23-A 新功能): 按 bookId 累加秒数到 localStorage,
  // 30s tick 一次, 隐藏 tab 暂停计数(document.visibilityState), unmount 时按真实间隔 flush。
  // 与 ae 滚动位置 / af 自动夜间 effect 使用不同 localStorage key, 互不冲突。
  // 仅在 bookId 已知(data 加载完毕)后启动, 避免空 key 误写。
  const readTimeBookId = data?.book.id
  useEffect(() => {
    if (!readTimeBookId) return
    const key = readTimeKey(readTimeBookId)
    // 初次进入读取已有累计, 防止跨 mount 丢失(同书换章时 remount 会重新进 effect)。
    // 用 setTimeout(0) 把 setState 推迟到 effect body 之外, 避免 react-hooks/set-state-in-effect 告警。
    const initFromStorage = () => {
      try {
        const raw = localStorage.getItem(key)
        if (raw) {
          const n = Number(raw) || 0
          if (n > 0) setReadTime(n)
        }
      } catch {
        /* 隐私模式 / 配额满 → 静默 */
      }
    }
    let lastTick = Date.now()
    const flush = () => {
      const now = Date.now()
      const delta = Math.round((now - lastTick) / 1000)
      // 仅在可见时累计(隐藏 tab 不计时, 避免后台停留虚高)
      if (delta > 0 && document.visibilityState === 'visible') {
        try {
          const total = (Number(localStorage.getItem(key)) || 0) + delta
          localStorage.setItem(key, String(total))
          setReadTime(total)
        } catch {
          /* 隐私模式 / 配额满 → 静默 */
        }
      }
      lastTick = now
    }
    const initTimer = window.setTimeout(initFromStorage, 0)
    const interval = window.setInterval(flush, READ_TIME_TICK_MS)
    // 切回可见时重置 lastTick, 避免长时间隐藏后首 tick 把隐藏期秒数累加
    const onVis = () => {
      if (document.visibilityState === 'visible') lastTick = Date.now()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearTimeout(initTimer)
      window.clearInterval(interval)
      flush() // unmount 时按真实间隔 flush 残余(用户 45s 关闭页 → 加 45s 非 30s)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [readTimeBookId])

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  // canonical/OG 地址按站点伪静态风格生成(与地址栏一致; query 风格即原生查询串;
  // 伪静态默认站/域名匹配站省略 ?site=, 与 PublicSite.navigate 同口径)
  const readUrl = data
    ? viewToUrl({ view: 'read', chapterId: data.chapter.id }, (site.pseudoStatic && site.pseudoStatic !== 'query' && isSiteImplicit(sites, site.id)) ? '' : site.id, site.pseudoStatic)
    : undefined
  const readVars = {
    ...siteVars(site),
    ...(data
      ? {
          book: data.book.name,
          author: data.book.author,
          keywords: data.book.keywords,
          words: formatWords(data.chapter.wordCount),
          status: statusLabel(data.book.status),
          // classic 预设的 read 描述 = 历史拼法(intro 直传); 其余预设模板内引用
          intro: `${data.book.name} ${data.chapter.title} 在线阅读，${formatWords(data.chapter.wordCount)}。`,
        }
      : {}),
    ...(data ? { chapter: data.chapter.title } : {}),
  }
  useSiteSEO({
    title: data ? seoTitle(site, 'read', readVars) : `阅读 - ${site.name}`,
    description: data ? seoDesc(site, 'read', readVars) : undefined,
    keywords: data?.book.keywords || undefined,
    canonicalPath: readUrl,
    site,
    jsonLd: data
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: data.chapter.title,
            name: data.chapter.title,
            isPartOf: { '@type': 'Book', name: data.book.name },
            author: { '@type': 'Person', name: data.book.author },
            inLanguage: 'zh-CN',
            wordCount: data.chapter.wordCount,
            url: readUrl ? `${origin}${readUrl}` : `${origin}/`,
          },
        ]
      : [],
  })

  if (!chapterId) return <ErrorState message="缺少章节参数" />
  if (error) return <ErrorState message="章节不存在" detail={error} />

  // 按主题阅读布局原型分发（缺省回退 classic）
  const layout = readOf(theme).layout
  const shared = {
    data,
    loading,
    fontSize,
    night,
    onFontSize: (delta: number) => setFontSize((s) => Math.min(24, Math.max(14, s + delta))),
    onToggleNight: () => setNight((n) => !n),
    // 用户可调行高/阅读宽度 (Task 8-B); 透传给布局, 由其在文内工具条暴露 cycle 按钮
    lineHeight: readPrefs.lineHeight,
    measure: readPrefs.measure,
    onLineHeight: (lh: number) => setReadPrefs((p) => ({ ...p, lineHeight: lh })),
    onMeasure: (w: number) => setReadPrefs((p) => ({ ...p, measure: w })),
  }

  // 阅读预设 (Task 13-A): 字号/行距/宽度 三参数一档切换; 点击同步设置三项并持久化到
  // readPrefs (含 fontSize 镜像) + 独立 fontSize state (兼容旧 READER_FONT_KEY 链路)。
  // 当前命中判定: 三参数完全等于某档时高亮, 否则无高亮 (用户自定义档视为"非预设")。
  const applyPreset = (preset: ReadPreset) => {
    setFontSize(preset.fontSize)
    setReadPrefs((p) => ({ ...p, fontSize: preset.fontSize, lineHeight: preset.lineHeight, measure: preset.measure }))
  }
  const matchedPreset =
    READ_PRESETS.find(
      (p) =>
        p.fontSize === fontSize &&
        p.lineHeight === readPrefs.lineHeight &&
        p.measure === readPrefs.measure,
    ) ?? null

  // 续读 toast: 跨布局统一浮顶, 高 z 覆盖沉浸式 fixed 容器; pili 布局有 sticky 顶栏, 下移到 top-16 避免遮挡
  const v = theme.vars
  const toastTop = layout === 'pili' ? 'top-16' : 'top-2'
  // 预设条位置: 与 toast 同列但稍下移(top-12), 避免与 toast 同位重叠; pili 顶栏较厚再下移
  const presetTop = layout === 'pili' ? 'top-24' : 'top-12'
  const resumeNotice = resumeToast ? (
    <div
      className={`fixed left-1/2 ${toastTop} z-[80] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1.5 text-xs shadow-lg backdrop-blur`}
      style={{ background: v.surfaceAlt, color: v.text, border: `1px solid ${v.primary}`, borderRadius: v.radius }}
      role="status"
      aria-live="polite"
    >
      <span className="hidden truncate sm:inline" style={{ color: v.textMuted }}>
        上次阅读到
      </span>
      <span className="max-w-[40vw] truncate font-medium" style={{ color: v.text }}>
        {resumeToast.title}
      </span>
      <button
        type="button"
        onClick={() => {
          const id = resumeToast.id
          setResumeToast(null)
          navigate({ view: 'read', chapterId: id })
        }}
        className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-opacity hover:opacity-80"
        style={{ background: v.primary, color: v.primaryText, borderRadius: v.radius }}
        aria-label={`继续阅读《${resumeToast.title}》`}
      >
        继续阅读
      </button>
      <button
        type="button"
        onClick={() => setResumeToast(null)}
        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-base leading-none transition-opacity hover:opacity-70"
        style={{ color: v.textMuted }}
        aria-label="关闭续读提示"
      >
        ×
      </button>
    </div>
  ) : null

  // 预设条: 顶部居中浮条, 3 档按钮, 命中档高亮 (Task 13-A 新功能);
  // 仅在章节内容就绪后渲染, 避免加载壳阶段空浮条干扰
  const presetsBar = data ? (
    <div
      className={`fixed left-1/2 ${presetTop} z-[60] flex -translate-x-1/2 items-center gap-1.5 rounded-full px-1.5 py-1 text-xs shadow-lg backdrop-blur`}
      style={{ background: v.surfaceAlt, border: `1px solid ${v.border}`, borderRadius: v.radius }}
      role="group"
      aria-label="阅读模式预设"
    >
      <span className="hidden pl-1 pr-0.5 text-[10px] sm:inline" style={{ color: v.textMuted }}>
        预设
      </span>
      {READ_PRESETS.map((p) => {
        const active = matchedPreset?.id === p.id
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => applyPreset(p)}
            aria-pressed={active}
            aria-label={`${p.name}模式: 字号 ${p.fontSize}px / 行距 ${p.lineHeight} / 宽度 ${p.measure}px`}
            className="inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium transition-transform hover:scale-105"
            style={
              active
                ? { background: v.primary, color: v.primaryText, borderRadius: v.radius }
                : { color: v.text, borderRadius: v.radius }
            }
          >
            {p.name}
          </button>
        )
      })}
    </div>
  ) : null

  // 自动夜间模式触发按钮 (Task 18-A 新功能): 右上角浮节点, 点击开 Popover 配置。
  // 与 presetsBar / resumeNotice 同样只在数据就绪后渲染; 与顶部 resumeNotice 错开位置 (右上 vs 顶部居中)。
  // 按钮隐含状态语义: 启用时以 primary 色高亮 + 显示当前区间 (如 "19-6"), 未启用时弱化 + 仅显 "自动"。
  const autoNightPill = data ? (
    <div
      className="fixed right-3 top-2 z-[55] sm:right-4"
      role="group"
      aria-label="自动夜间模式设置"
    >
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-9 min-w-[3.25rem] items-center gap-1 rounded-full px-3 text-xs font-medium shadow-lg backdrop-blur transition-transform hover:scale-105"
            style={{
              background: v.surfaceAlt,
              color: autoNight.enabled ? v.primary : v.textMuted,
              border: `1px solid ${autoNight.enabled ? v.primary : v.border}`,
              borderRadius: v.radius,
            }}
            aria-label={`自动夜间模式${autoNight.enabled ? ` (已启用, ${autoNight.startHour}:00-${autoNight.endHour}:00 区间)` : ' (未启用)'}`}
            aria-haspopup="dialog"
          >
            <Clock className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden sm:inline">{autoNight.enabled ? `${autoNight.startHour}-${autoNight.endHour}` : '自动'}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          className="w-64 p-3"
          style={{ background: v.surface, color: v.text, borderColor: v.border, borderRadius: v.radius }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-sm font-medium">自动夜间模式</span>
              <span className="mt-0.5 text-[11px]" style={{ color: v.textMuted }}>
                按本地时间自动切换
              </span>
            </div>
            <Switch
              checked={autoNight.enabled}
              onCheckedChange={(checked) => setAutoNight((p) => ({ ...p, enabled: checked }))}
              aria-label="启用自动夜间模式"
            />
          </div>
          <div className="mt-3">
            <span className="mb-1.5 block text-[11px] uppercase tracking-wide" style={{ color: v.textMuted }}>
              时间范围
            </span>
            <div className="flex gap-1.5">
              {AUTO_NIGHT_PRESETS.map((preset) => {
                const active = autoNight.startHour === preset.startHour && autoNight.endHour === preset.endHour
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setAutoNight((p) => ({ ...p, startHour: preset.startHour, endHour: preset.endHour }))}
                    aria-pressed={active}
                    className="inline-flex h-8 flex-1 items-center justify-center rounded-md text-xs font-medium transition-colors"
                    style={
                      active
                        ? { background: v.primary, color: v.primaryText, borderRadius: v.radius }
                        : { border: `1px solid ${v.border}`, color: v.text, borderRadius: v.radius }
                    }
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </div>
          {autoNight.enabled && (
            <p className="mt-3 text-[11px] leading-relaxed" style={{ color: v.textMuted }}>
              进入阅读页与每 5 分钟复查时, 若本地时间在 {autoNight.startHour}:00-{autoNight.endHour}:00 区间内, 自动启用墨黑模式; 手动切换仍可临时覆盖。
            </p>
          )}
        </PopoverContent>
      </Popover>
    </div>
  ) : null

  // 语言切换 pill (简/繁/EN): 右上角浮节点, 紧邻自动夜间按钮左侧。
  // 繁体(zh-TW): OpenCC 即时转换, 零延迟; 英文(en): 查翻译缓存, 未翻译时显示提示。
  const LANG_OPTIONS = [
    { code: 'zh-CN', label: '简' },
    { code: 'zh-TW', label: '繁' },
    { code: 'en', label: 'EN' },
  ]
  const langPill = data ? (
    <div
      className="fixed right-14 top-2 z-[55] sm:right-20"
      role="group"
      aria-label="阅读语言切换"
    >
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-9 min-w-[3.25rem] items-center gap-1 rounded-full px-3 text-xs font-medium shadow-lg backdrop-blur transition-transform hover:scale-105"
            style={{
              background: v.surfaceAlt,
              color: lang !== 'zh-CN' ? v.primary : v.textMuted,
              border: `1px solid ${lang !== 'zh-CN' ? v.primary : v.border}`,
              borderRadius: v.radius,
            }}
            aria-label={`阅读语言: ${LANG_OPTIONS.find((o) => o.code === lang)?.label || '简'}${lang !== 'zh-CN' ? ' (已切换)' : ''}`}
            aria-haspopup="dialog"
          >
            <Languages className="h-3.5 w-3.5" aria-hidden />
            <span>{LANG_OPTIONS.find((o) => o.code === lang)?.label || '简'}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          className="w-48 p-3"
          style={{ background: v.surface, color: v.text, borderColor: v.border, borderRadius: v.radius }}
        >
          <div className="mb-2">
            <span className="text-sm font-medium">阅读语言</span>
            <p className="mt-0.5 text-[11px]" style={{ color: v.textMuted }}>
              繁体即时转换 · 英文需先翻译
            </p>
          </div>
          <div className="flex gap-1.5">
            {LANG_OPTIONS.map((opt) => {
              const active = lang === opt.code
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setLang(opt.code)}
                  aria-pressed={active}
                  className="inline-flex h-8 flex-1 items-center justify-center rounded-md text-xs font-medium transition-colors"
                  style={
                    active
                      ? { background: v.primary, color: v.primaryText, borderRadius: v.radius }
                      : { border: `1px solid ${v.border}`, color: v.text, borderRadius: v.radius }
                  }
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
          {lang === 'en' && (
            <p className="mt-3 text-[11px] leading-relaxed" style={{ color: v.textMuted }}>
              英文翻译在后台采集时自动进行。如内容仍为简体, 说明翻译正在排队或翻译服务未启用(ENABLE_TRANSLATE=1)。
            </p>
          )}
        </PopoverContent>
      </Popover>
    </div>
  ) : null

  // 阅读时长小角标 (Task 23-A 新功能): 右下角浮节点, 仅当累计 > 0 时显示。
  // 位置避开 autoNightPill(右上)与 resumeNotice(顶部居中), 放右下 z 较低, 不遮挡阅读内容。
  // 与 autoNightPill 同款 backdrop-blur + surfaceAlt 背景, 视觉一致。
  const readTimeBadge = data && readTime > 0 ? (
    <div
      className="fixed bottom-3 right-3 z-[50] inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] shadow-lg backdrop-blur sm:bottom-4 sm:right-4"
      style={{ background: v.surfaceAlt, color: v.textMuted, border: `1px solid ${v.border}`, borderRadius: v.radius }}
      role="status"
      aria-live="polite"
      aria-label={`已阅读 ${formatReadTime(readTime)}`}
      title={`本书累计阅读时长 (按书 ID 分桶, 隐藏 tab 不计时)`}
    >
      <Clock className="h-3 w-3" aria-hidden />
      <span>已读 {formatReadTime(readTime)}</span>
    </div>
  ) : null

  // 章节完整性提示 (采集端 checktxt 标记透出): 共享组件按主题中性色渲染, 见 bits.ChapterStatusNotice
  const statusNotice = data ? (
    <ChapterStatusNotice chapterId={data.chapter.id} contentStatus={data.chapter.contentStatus} />
  ) : null

  if (layout === 'immersive')
    return (
      <>
        {resumeNotice}
        {presetsBar}
        {autoNightPill}
        {langPill}
        {readTimeBadge}
        {statusNotice}
        <ReadImmersive key={`ri-${chapterId || ''}`} {...shared} />
      </>
    )
  if (layout === 'paginated')
    return (
      <>
        {resumeNotice}
        {presetsBar}
        {autoNightPill}
        {langPill}
        {readTimeBadge}
        {statusNotice}
        <ReadPaginated key={`rp-${chapterId || ''}`} {...shared} />
      </>
    )
  if (layout === 'pili')
    return (
      <>
        {resumeNotice}
        {presetsBar}
        {autoNightPill}
        {langPill}
        {readTimeBadge}
        {statusNotice}
        <ReadPili key={`rpl-${chapterId || ''}`} {...shared} />
      </>
    )
  return (
    <>
      {resumeNotice}
      {presetsBar}
      {autoNightPill}
      {langPill}
      {readTimeBadge}
      {statusNotice}
      <ReadClassic key={`rc-${chapterId || ''}`} {...shared} />
    </>
  )
}
