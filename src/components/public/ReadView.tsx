// ============================================================
// 阅读视图 — 多布局编排器
// - 数据获取 / 字号·夜间偏好持久化 / SEO 保持不变
// - 布局形态按 theme.read.layout 分发三种阅读原型:
//     classic 典书版(仿 guichuideng) / immersive 沉浸暗色(仿 uaa) / paginated 分页横滑
// - 主题缺 read 配置时经 readOf() 回退缺省值, 向后兼容
// - 书签自动保存 + 续读 toast (localStorage, 隐私模式 try/catch 兜底)
// - 键盘快捷键: ← 上一章 / → 下一章 (输入框聚焦 / paginated 布局跳过)
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { fetchChapter } from './data'
import type { ChapterData } from './types'
import { usePublic } from './ctx'
import { formatWords, useSiteSEO } from './seo'
import { ErrorState } from './bits'
import { readOf } from '@/lib/crawl/themes'
import { ReadClassic } from './read-layouts/ReadClassic'
import { ReadImmersive } from './read-layouts/ReadImmersive'
import { ReadPaginated } from './read-layouts/ReadPaginated'
import { ReadPili } from './read-layouts/ReadPili'

const READER_FONT_KEY = 'public_reader_fontSize'
const READER_NIGHT_KEY = 'public_reader_night'
const bookmarkKey = (bookId: string) => `heis:bookmark:${bookId}`

interface BookmarkEntry {
  chapterId: string
  chapterTitle: string
  savedAt: number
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
  const { site, theme, navigate } = usePublic()
  const [data, setData] = useState<ChapterData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // 字号/夜间模式持久化到 localStorage（SSR 侧返回默认值，前台视图均为客户端渲染，无 hydration 冲突）
  const [fontSize, setFontSize] = useState(readStoredFontSize)
  const [night, setNight] = useState(readStoredNight)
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
    fetchChapter(chapterId)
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
  }, [chapterId])

  // 书签保存(纯外部写入, 无 setState): data 变化即把当前章节写回 localStorage, 下次进同书可续读
  useEffect(() => {
    if (!data) return
    writeBookmark(data.book.id, { chapterId: data.chapter.id, chapterTitle: data.chapter.title, savedAt: Date.now() })
  }, [data])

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

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  useSiteSEO({
    title: data ? `${data.chapter.title}_${data.book.name} - ${site.name}` : `阅读 - ${site.name}`,
    description: data ? `${data.book.name} ${data.chapter.title} 在线阅读，${formatWords(data.chapter.wordCount)}。` : undefined,
    keywords: data?.book.keywords || undefined,
    canonicalPath: data ? `/?view=read&chapter=${data.chapter.id}&site=${site.id}` : undefined,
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
            url: `${origin}/?view=read&chapter=${data.chapter.id}&site=${site.id}`,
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
  }

  // 续读 toast: 跨布局统一浮顶, 高 z 覆盖沉浸式 fixed 容器; pili 布局有 sticky 顶栏, 下移到 top-16 避免遮挡
  const v = theme.vars
  const toastTop = layout === 'pili' ? 'top-16' : 'top-2'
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

  if (layout === 'immersive')
    return (
      <>
        {resumeNotice}
        <ReadImmersive key={`ri-${chapterId || ''}`} {...shared} />
      </>
    )
  if (layout === 'paginated')
    return (
      <>
        {resumeNotice}
        <ReadPaginated key={`rp-${chapterId || ''}`} {...shared} />
      </>
    )
  if (layout === 'pili')
    return (
      <>
        {resumeNotice}
        <ReadPili key={`rpl-${chapterId || ''}`} {...shared} />
      </>
    )
  return (
    <>
      {resumeNotice}
      <ReadClassic key={`rc-${chapterId || ''}`} {...shared} />
    </>
  )
}
