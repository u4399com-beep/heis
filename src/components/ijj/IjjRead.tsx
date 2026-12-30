// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 目录页 + 正文页
// 两页在源站均无搜索头与站点页脚(IjjLayout 壳只渲染顶栏 → 本组件本体 → 右下浮动工具),
// 两个组件各自渲染根容器; 结构/class/inline style 逐节点对照快照
// scripts/ijjxsxzw-snapshot/reader/reader.html(目录页) 与 chapter/chapter.html(正文页)。
//   IjjReaderIndex({ bookId })               源 URL /read/{id}/
//     div.read-wrap > article.read-panel.wt-on > h1.read-title「{书名}全文阅读」
//       + div.read-meta(作者/大小/上传时间/TXT下载) + div.read-intro(内容提要)
//       + div.wt-acts(开始阅读) + div.wt-bar(章节目录·共 N 节·倒序⇅) + ul.chapter-list
//       + div.read-foot; 样式 public/ijj.css + public/ijj-reader.css
//     目录全量加载: fetchBook(bid, 1, 300) 取 tocTotal → 剩余分页每批 6 个并发 → 去重按 idx 升序
//   IjjChapter({ chapterId, bookId })        源 URL /read/{id}/{cid}.html (body.read-v3)
//     div.view_top(.sk_gb: 背景色块 ×6 + 「更多▾」折叠 read-extra-panel: 字号滑块/字体下拉/
//       字体颜色/双击滚屏) + div.view_t(h1 + view_intro) + div.view_content(#view_content_txt 段落)
//       + div.view_page(vp-pc/vp-mob 翻页 + r-prog 进度滑块 + view_tips) + div.footer + a#btn
//     样式仅 public/ijj-read.css; <html> 主题变量由壳注入默认纸白(主题 5), 本组件按用户
//     设置覆写同一组变量(--bg/--bg-soft/--panel/--paper/--card/--reading-size/--reading-family)
//     并持久化 localStorage(useSyncExternalStore 读取: SSR/首帧用默认值避免 hydration 不一致),
//     卸载时还原主题 5 默认值, 避免残留到其它视图。
// ============================================================
'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'
import { fetchBook, fetchChapter, type BookDetailData } from '../public/data'
import type { ChapterData, TocChapter } from '../public/types'
import { siteParamFor, usePublic, viewToUrl, type ViewParams } from '../public/ctx'
import { useSiteSEO, siteVars, seoTitle, seoDesc } from '../public/seo'
import { fmtWan } from './tokens'
import { AdSlot } from '../public/AdSlot'
import { ChapterStatusNotice } from '../public/bits'

// ---------------- 共享: 段落 / 时间 / 目录 ----------------

/** 正文 HTML → 段落数组(与 JiuxiaoRead.toParagraphs 同实现, 复制到本文件, 不跨文件引用私有函数) */
function toParagraphs(html: string): string[] {
  if (!html) return []
  const txt = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
  return txt
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** ISO 时间 → 源站「上传时间」口径 YYYY-MM-DD HH:mm:ss */
function fmtDateTime(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const TOC_PAGE = 300

/** 按 id 去重并按 idx 升序 */
function uniqById(list: TocChapter[]): TocChapter[] {
  const seen = new Set<string>()
  return list
    .filter((c) => { if (seen.has(c.id)) return false; seen.add(c.id); return true })
    .sort((a, b) => a.idx - b.idx)
}

/**
 * 一次性拉全目录(仿 JiuxiaoRead.loadAllCatalog): 首页(300 条)拿 tocTotal → 剩余分页每批 6 个
 * 并发 → 去重排序。onProgress 逐批回调(首页到达即可先渲染), more=true 表示剩余分页仍在加载。
 */
async function fetchAllToc(bookId: string, onProgress: (first: BookDetailData, chapters: TocChapter[], more: boolean) => void): Promise<void> {
  const first = await fetchBook(bookId, 1, TOC_PAGE)
  const collected: TocChapter[] = [...first.chapters]
  const totalPages = Math.ceil(first.tocTotal / TOC_PAGE) || 1
  const rest = Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) => i + 2)
  const emit = (more: boolean) => onProgress(first, uniqById(collected), more)
  emit(rest.length > 0)
  for (let i = 0; i < rest.length; i += 6) {
    const batch = rest.slice(i, i + 6)
    const results = await Promise.all(
      batch.map((p) => fetchBook(bookId, p, TOC_PAGE).then((r) => r.chapters).catch(() => [] as TocChapter[])),
    )
    collected.push(...results.flat())
    emit(i + 6 < rest.length)
  }
}

interface CatalogState {
  bid: string
  /** 首页响应(book 详情 + tocTotal) */
  data: BookDetailData | null
  /** 已到手的章节(去重升序, 逐批增长) */
  chapters: TocChapter[]
  /** 剩余分页仍在加载 */
  more: boolean
  err: string
}

/** 目录页/正文页共用: 按 bookId 全量目录(仅 bookId 就绪时加载; 状态按 bid 键控避免串书) */
function useIjjCatalog(bookId?: string) {
  const [st, setSt] = useState<CatalogState | null>(null)
  useEffect(() => {
    if (!bookId) return
    let alive = true
    fetchAllToc(bookId, (data, chapters, more) => {
      if (!alive) return
      setSt({ bid: bookId, data, chapters, more, err: '' })
    }).catch((e: Error) => {
      if (!alive) return
      setSt((prev) => ({
        bid: bookId,
        data: prev && prev.bid === bookId ? prev.data : null,
        chapters: prev && prev.bid === bookId ? prev.chapters : [],
        more: false,
        err: e.message || '目录加载失败',
      }))
    })
    return () => { alive = false }
  }, [bookId])
  const cur = st && bookId && st.bid === bookId ? st : null
  return {
    data: cur ? cur.data : null,
    chapters: cur ? cur.chapters : [],
    total: cur && cur.data ? cur.data.tocTotal : 0,
    err: cur ? cur.err : '',
    loading: !!bookId && (!cur || cur.more),
  }
}

// ---------------- 正文页阅读设置(localStorage 持久化 + 跨组件同步) ----------------

const KEYS = { bg: 'ijj:read:bg', size: 'ijj:read:size', family: 'ijj:read:family', color: 'ijj:read:color' } as const
const SET_EVENT = 'ijj:read:setting-change'

function readStore(key: string): string | null {
  try { return window.localStorage.getItem(key) } catch { return null }
}
function writeStore(key: string, val: string) {
  try { window.localStorage.setItem(key, val) } catch { /* 隐私模式忽略 */ }
  window.dispatchEvent(new Event(SET_EVENT))
}
function subscribeStore(cb: () => void) {
  window.addEventListener('storage', cb)
  window.addEventListener(SET_EVENT, cb)
  return () => {
    window.removeEventListener('storage', cb)
    window.removeEventListener(SET_EVENT, cb)
  }
}

/** 字符串 → 枚举 id(非候选值回退 fallback) */
function pickId<K extends string>(v: string, options: readonly K[], fallback: K): K {
  return (options as readonly string[]).includes(v) ? (v as K) : fallback
}

/** 枚举型设置(仅接受候选值); SSR/首帧返回默认值避免 hydration 不一致, 挂载后自动同步 */
function useReadChoice<K extends string>(key: string, options: readonly K[], fallback: K): [K, (v: K) => void] {
  const getSnapshot = useCallback((): K => pickId(readStore(key) || '', options, fallback), [key, options, fallback])
  const val = useSyncExternalStore(subscribeStore, getSnapshot, () => fallback)
  const set = useCallback((v: K) => writeStore(key, v), [key])
  return [val, set]
}

/** 字号: 源站 read.js 滑块 16~36(read.css 刻度按此范围绘制), 默认 23 */
const FS_MIN = 16
const FS_MAX = 36
const FS_DEFAULT = 23
function clampSize(n: number): number {
  return Number.isFinite(n) && n >= FS_MIN && n <= FS_MAX ? Math.round(n) : FS_DEFAULT
}
function useReadSize(): [number, (n: number) => void] {
  const getSnapshot = useCallback((): number => clampSize(Number(readStore(KEYS.size))), [])
  const size = useSyncExternalStore(subscribeStore, getSnapshot, () => FS_DEFAULT)
  const set = useCallback((n: number) => writeStore(KEYS.size, String(clampSize(n))), [])
  return [size, set]
}

// ---------------- 正文页主题(背景预设)变量表 ----------------

const THEME_IDS = ['1', '2', '3', '4', '5', '6'] as const
type ThemeId = (typeof THEME_IDS)[number]
/** 色块在页面上的排列顺序(源 html: c1 c2 c3 c6 c4 c5) */
const THEME_SWATCH_ORDER: readonly ThemeId[] = ['1', '2', '3', '6', '4', '5']

interface ReadTheme {
  id: ThemeId
  /** 色块 title(源 html) */
  name: string
  /** 变量表(与源站 read.js 写入 <html style> 的键集/格式一致, 不含 reading-size/family) */
  vars: string
  /** 页面底色(body background 与 html background-color, 源格式 rgb(r, g, b)) */
  bg: string
  /** 正文纸色(view_t/view_content/view_page/view_tips 内联 background) */
  paper: string
}

/**
 * 主题 5「雪白世界」= 默认纸白, 逐值取自 chapter.html 的 <html style>(源站 read.js 实测输出)。
 * 其余 5 套的变量值: 源站 read.js 不在快照内, 按色块名(蓝/灰/绿/黄/粉)与色块色配的浅色系近似,
 * 变量键集与字符串格式与主题 5 完全一致。
 */
const THEME_DEFAULT: ReadTheme = {
  id: '5', name: '雪白世界', bg: 'rgb(242, 242, 242)', paper: 'rgb(255, 255, 255)',
  vars: '--bg: #f2f2f2; --bg-soft: #e8e8e8; --panel: #ffffff; --panel-2: #f5f5f5; --paper: #ffffff; --card: #ffffff; --title-1: #ffffff; --title-2: #f2f2f2; --title-border: #cdcdcd; --footer-1: #f8f8f8; --footer-2: #ececec; --line: #dcdcdc; --ink: #272727; --muted: #666666; --link: #3b3b3b; --link-hover: #0d5db8; --accent-2: #3b3b3b; --accent: #0d5db8; --glass-bg: rgba(247, 247, 247, 0.38); --glass-strong: rgba(255, 255, 255, 0.5); --intro-line: #d2d2d2; --btn-bg: #ffffff; --btn-border: #c6c6c6; --btn-arrow: #37536f;',
}
const THEMES: readonly ReadTheme[] = [
  {
    id: '1', name: '蓝色回忆', bg: 'rgb(220, 236, 255)', paper: 'rgb(255, 255, 255)',
    vars: '--bg: #dcecff; --bg-soft: #cfe3f7; --panel: #ffffff; --panel-2: #eef5fd; --paper: #ffffff; --card: #ffffff; --title-1: #ffffff; --title-2: #e2effc; --title-border: #b9d0ea; --footer-1: #f5f9ff; --footer-2: #e8f0fa; --line: #c6d7ea; --ink: #1f2d3d; --muted: #5f6f80; --link: #1f4f8f; --link-hover: #0d5db8; --accent-2: #1f4f8f; --accent: #0d5db8; --glass-bg: rgba(223, 238, 255, 0.38); --glass-strong: rgba(255, 255, 255, 0.5); --intro-line: #b9cfe6; --btn-bg: #ffffff; --btn-border: #b9cfe4; --btn-arrow: #37536f;',
  },
  {
    id: '2', name: '灰色天空', bg: 'rgb(227, 227, 227)', paper: 'rgb(244, 244, 244)',
    vars: '--bg: #e3e3e3; --bg-soft: #d6d6d6; --panel: #f2f2f2; --panel-2: #e8e8e8; --paper: #f4f4f4; --card: #f4f4f4; --title-1: #f6f6f6; --title-2: #e8e8e8; --title-border: #c4c4c4; --footer-1: #efefef; --footer-2: #e0e0e0; --line: #cfcfcf; --ink: #333333; --muted: #666666; --link: #444444; --link-hover: #0d5db8; --accent-2: #444444; --accent: #0d5db8; --glass-bg: rgba(232, 232, 232, 0.38); --glass-strong: rgba(255, 255, 255, 0.45); --intro-line: #c8c8c8; --btn-bg: #f7f7f7; --btn-border: #bdbdbd; --btn-arrow: #37536f;',
  },
  {
    id: '3', name: '青山不老', bg: 'rgb(207, 231, 212)', paper: 'rgb(232, 243, 234)',
    vars: '--bg: #cfe7d4; --bg-soft: #c3ddc8; --panel: #e8f3ea; --panel-2: #dcecdf; --paper: #e8f3ea; --card: #e8f3ea; --title-1: #e8f3ea; --title-2: #d5ead8; --title-border: #a9cbaf; --footer-1: #e1eee3; --footer-2: #d3e6d6; --line: #b6d6bd; --ink: #2b3a2e; --muted: #5f6f62; --link: #2f5d3a; --link-hover: #0d5db8; --accent-2: #2f5d3a; --accent: #2f7d43; --glass-bg: rgba(213, 234, 218, 0.38); --glass-strong: rgba(255, 255, 255, 0.45); --intro-line: #aacfb2; --btn-bg: #f1f7f2; --btn-border: #a8c9b0; --btn-arrow: #37536f;',
  },
  {
    id: '4', name: '明黄清俊', bg: 'rgb(242, 231, 171)', paper: 'rgb(251, 244, 217)',
    vars: '--bg: #f2e7ab; --bg-soft: #ecdf9d; --panel: #faf3d6; --panel-2: #f3e9bf; --paper: #fbf4d9; --card: #fbf4d9; --title-1: #fbf4d9; --title-2: #f3e8bd; --title-border: #d8c886; --footer-1: #f6edc6; --footer-2: #eddf9f; --line: #dccf95; --ink: #3a3020; --muted: #6e6247; --link: #6b5426; --link-hover: #0d5db8; --accent-2: #6b5426; --accent: #a67c1e; --glass-bg: rgba(247, 236, 189, 0.38); --glass-strong: rgba(255, 255, 255, 0.45); --intro-line: #d5c682; --btn-bg: #fdf7dd; --btn-border: #d2c17c; --btn-arrow: #37536f;',
  },
  THEME_DEFAULT,
  {
    id: '6', name: '粉红世家', bg: 'rgb(244, 206, 214)', paper: 'rgb(253, 238, 241)',
    vars: '--bg: #f4ced6; --bg-soft: #ecbcc7; --panel: #fdeef1; --panel-2: #f8dde3; --paper: #fdeef1; --card: #fdeef1; --title-1: #fdeef1; --title-2: #f5dbe1; --title-border: #ddb3bd; --footer-1: #f9e6ea; --footer-2: #f0d2d9; --line: #e2bcc4; --ink: #3a2a2e; --muted: #6f5f63; --link: #7a3f4c; --link-hover: #0d5db8; --accent-2: #7a3f4c; --accent: #a95568; --glass-bg: rgba(249, 222, 227, 0.38); --glass-strong: rgba(255, 255, 255, 0.5); --intro-line: #ddb3bd; --btn-bg: #fdf1f3; --btn-border: #dcb0ba; --btn-arrow: #37536f;',
  },
]
function themeOf(id: ThemeId): ReadTheme {
  return THEMES.find((t) => t.id === id) || THEME_DEFAULT
}

/** 字体下拉(option 文案/值顺序照 html); value 写入 --reading-family */
const FAMILY_IDS = ['1', '2', '3', '4', '5'] as const
type FamilyId = (typeof FAMILY_IDS)[number]
const FAMILIES: Record<FamilyId, { label: string; value: string }> = {
  '1': { label: '默认', value: 'inherit' },
  '2': { label: '宋体', value: 'SimSun, 宋体, Songti SC, serif' },
  '3': { label: '雅黑', value: '"Microsoft YaHei", 微软雅黑, sans-serif' },
  '4': { label: '楷体', value: 'KaiTi, 楷体, STKaiti, serif' },
  '5': { label: '黑体', value: 'SimHei, 黑体, sans-serif' },
}

/** 字体颜色菜单(顺序照 html: hei red lv blue zong); rgb 写入 #view_content_txt 内联 color */
const COLOR_IDS = ['5', '1', '2', '3', '4'] as const
type ColorId = (typeof COLOR_IDS)[number]
const INKS: Record<ColorId, { li: string; label: string; rgb: string }> = {
  '5': { li: 'hei', label: '黑色', rgb: 'rgb(39, 35, 31)' },
  '1': { li: 'red', label: '红色', rgb: 'rgb(140, 31, 25)' },
  '2': { li: 'lv', label: '绿色', rgb: 'rgb(44, 107, 51)' },
  '3': { li: 'blue', label: '蓝色', rgb: 'rgb(23, 79, 141)' },
  '4': { li: 'zong', label: '棕色', rgb: 'rgb(110, 74, 47)' },
}

/**
 * 把主题变量写到 <html style>(与源站 JS 同格式: 变量表 + --reading-size/--reading-family +
 * background-color)并同步 data-read-theme/data-read-pal 与 <body> 背景(!important, 源站同款)。
 */
function applyReadTheme(t: ReadTheme, size: number, family: string) {
  if (typeof document === 'undefined') return
  const html = document.documentElement
  html.dataset.readTheme = t.id
  html.dataset.readPal = t.id
  html.setAttribute('style', `${t.vars} --reading-size: ${size}px; --reading-family: ${family}; background-color: ${t.bg};`)
  document.body.style.setProperty('background', t.bg, 'important')
}

const NBSP2 = '\u00a0\u00a0'
const NBSP4 = '\u00a0\u00a0\u00a0\u00a0'

// ============================================================
// 目录页  源 URL /read/{id}/
// ============================================================
export function IjjReaderIndex({ bookId }: { bookId?: string }) {
  const { site, sites, navigate } = usePublic()
  const sp = siteParamFor(sites, site)
  const pse = site.pseudoStatic
  const [desc, setDesc] = useState(false)
  const cat = useIjjCatalog(bookId)
  const book = cat.data ? cat.data.book : null
  const chapters = cat.chapters
  const first = chapters.length ? chapters[0] : null
  const total = (cat.data ? cat.data.tocTotal : 0) || chapters.length
  const list = useMemo(() => (desc ? [...chapters].reverse() : chapters), [chapters, desc])
  const hrefFor = (p: ViewParams) => viewToUrl(p, sp, pse)
  const go = (p: ViewParams) => (e: ReactMouseEvent) => { e.preventDefault(); navigate(p) }
  const dlHref = bookId ? `/api/public/download?book=${encodeURIComponent(bookId)}` : '#'
  const introDesc = book ? book.intro.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const indexHref = bookId ? hrefFor({ view: 'read', bookId }) : undefined
  // SEO 预设合成变量(目录页: book 视觉, read 预设模板)
  const idxVars = book
    ? {
        ...siteVars(site),
        book: book.name,
        author: book.author,
        keywords: book.keywords,
        words: fmtWan(book.wordCount),
        intro: introDesc,
      }
    : {}

  // 视图 SEO: SPA 内切换后同步 TDK / canonical / Book JSON-LD(首载由 page.tsx SSR 产出);
  // useSiteSEO 内部按 JSON.stringify 后的字符串做 effect 依赖, 无需手动 memo
  const bookLd: Record<string, unknown>[] = book && indexHref
    ? [{
      '@context': 'https://schema.org',
      '@type': 'Book',
      name: book.name,
      author: { '@type': 'Person', name: book.author },
      url: `${origin}${indexHref}`,
      inLanguage: 'zh-CN',
    }]
    : []
  useSiteSEO({
    title: book ? seoTitle(site, 'read', idxVars) : `全文阅读 - ${site.name}`,
    description: book ? seoDesc(site, 'read', idxVars) || undefined : undefined,
    keywords: book ? book.keywords || site.keywords : site.keywords,
    canonicalPath: indexHref,
    site,
    jsonLd: bookLd,
  })

  if (!bookId) {
    return (
      <div className="read-wrap">
        <article className="read-panel wt-on"><div>缺少书籍参数，请从书籍页进入目录。</div></article>
      </div>
    )
  }
  if (!book) {
    return (
      <div className="read-wrap">
        <article className="read-panel wt-on"><div role="status">{cat.err || '正在加载目录…'}</div></article>
      </div>
    )
  }

  const startHref = first ? hrefFor({ view: 'read', bookId, chapterId: first.id }) : hrefFor({ view: 'read', bookId })
  return (
    <div className="read-wrap">
      <article className="read-panel wt-on">
        <h1 className="read-title">{book.name}全文阅读</h1>
        <div className="read-meta" data-rm-styled="1">
          <span className="rm-label">作者：</span><span className="rm-val">{book.author}</span>
          <span className="rm-sep">|</span>
          <span className="rm-label">大小：</span><span className="rm-val">{fmtWan(book.wordCount)}</span>
          <span className="rm-sep">|</span>
          <span className="rm-label">上传时间：</span><span className="rm-val">{fmtDateTime(book.updatedAt)}</span>
          <span className="rm-sep">|</span>
          <a href={dlHref}>TXT下载</a>
        </div>
        <div className="read-intro" data-ri-ready="1">
          <div className="ri-body"><span className="ri-label">内容提要：</span><span className="ri-text">{book.intro}</span></div>
        </div>
        <div className="wt-acts">
          {/* 目录未就绪(无首章)时禁用: 仅做语义链接, 不导航 */}
          <a
            className="wt-btn wt-go"
            href={startHref}
            aria-disabled={!first || undefined}
            onClick={(e) => { e.preventDefault(); if (first) navigate({ view: 'read', bookId, chapterId: first.id }) }}
          >
            开始阅读
          </a>
        </div>
        <div className="wt-bar">
          <h2>章节目录<small>共 {total} 节</small></h2>
          <div className="wt-segs"></div>
          <button type="button" className="wt-sort" onClick={() => setDesc((v) => !v)}>{desc ? '正序 ⇅' : '倒序 ⇅'}</button>
        </div>
        <ul className="chapter-list">
          {list.map((c) => (
            <li key={c.id}>
              <a href={hrefFor({ view: 'read', bookId, chapterId: c.id })} onClick={go({ view: 'read', bookId, chapterId: c.id })}>{c.title}</a>
            </li>
          ))}
        </ul>
        <div className="read-foot">《{book.name}》由{book.author}创作，章节内容由网友上传整理，本站提供在线阅读与TXT下载服务。</div>
      </article>
    </div>
  )
}

// ============================================================
// 正文页  源 URL /read/{id}/{cid}.html (body.read-v3)
// ============================================================
export function IjjChapter({ chapterId, bookId }: { chapterId?: string; bookId?: string }) {
  const { site, sites, navigate } = usePublic()
  const sp = siteParamFor(sites, site)
  const pse = site.pseudoStatic

  // 章节数据(按 cid 键控, 切章不串数据; 加载/错误态由 fresh/err 推导, 不在 effect 里同步 setState)
  const [st, setSt] = useState<{ cid: string; data: ChapterData } | null>(null)
  const [errSt, setErrSt] = useState<{ cid: string; msg: string } | null>(null)
  // 工具条 UI 状态
  const [moreOpen, setMoreOpen] = useState(false)
  const [ysOpen, setYsOpen] = useState(false)
  const [spOpen, setSpOpen] = useState(false)
  const [spVal, setSpVal] = useState(5)
  const [auto, setAuto] = useState<{ cid: string } | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const [showTop, setShowTop] = useState(false)
  const ysRef = useRef<HTMLDivElement>(null)
  // 阅读设置(localStorage 为唯一事实源)
  const [bgId, setBgId] = useReadChoice(KEYS.bg, THEME_IDS, '5')
  const [size, setSize] = useReadSize()
  const [familyId, setFamilyId] = useReadChoice(KEYS.family, FAMILY_IDS, '1')
  const [colorId, setColorId] = useReadChoice(KEYS.color, COLOR_IDS, '5')
  const theme = useMemo(() => themeOf(bgId), [bgId])
  const ink = INKS[colorId] || INKS['5']

  const fresh = st && st.cid === chapterId ? st.data : null
  const err = errSt && errSt.cid === chapterId ? errSt.msg : ''
  const ch = fresh ? fresh.chapter : null
  const bk = fresh ? fresh.book : null
  const bid = bookId || (bk ? bk.id : '')
  const cat = useIjjCatalog(bid || undefined)
  const idx = ch ? ch.idx : 0
  const total = cat.total
  const prevId = fresh && fresh.prev ? fresh.prev.id : ''
  const nextId = fresh && fresh.next ? fresh.next.id : ''
  // 首末章边界翻页: 源站上一章缺失时回书籍页(prevpage="/txt/{id}.html"), 本站同口径
  const prevPage: ViewParams | null = prevId
    ? { view: 'read', bookId: bid, chapterId: prevId }
    : bid ? { view: 'book', bookId: bid } : null
  const nextPage: ViewParams | null = nextId
    ? { view: 'read', bookId: bid, chapterId: nextId }
    : bid ? { view: 'book', bookId: bid } : null
  const firstCh = cat.chapters.length ? cat.chapters[0] : null
  const lastCh = !cat.loading && cat.chapters.length ? cat.chapters[cat.chapters.length - 1] : null

  // view_intro: 作者 · 分类 · 字数 · 上传时间(分类/字数/时间取目录首页的 book 详情, 不可得则省略)
  const introParts: string[] = []
  if (bk) {
    introParts.push(bk.author)
    const detail = cat.data ? cat.data.book : null
    if (detail && detail.category) introParts.push(detail.category)
    const words = (detail ? detail.wordCount : 0) || (ch ? ch.wordCount : 0)
    if (words) introParts.push(fmtWan(words))
    const time = fmtDateTime(detail ? detail.updatedAt : null)
    if (time) introParts.push(time)
  }
  const paras = useMemo(() => (ch ? toParagraphs(ch.content) : []), [ch])
  // read_mid 正文中部广告位: 段落 ≥6 时二分插入, 短章整段渲染(广告紧随其后)
  const midIdx = paras.length >= 6 ? Math.ceil(paras.length / 2) : paras.length

  const siteTitle = site.title || site.name
  const hrefFor = (p: ViewParams) => viewToUrl(p, sp, pse)
  const go = (p: ViewParams) => (e: ReactMouseEvent) => { e.preventDefault(); navigate(p) }
  const no = (e: ReactMouseEvent) => e.preventDefault()
  const indexHref = bid ? hrefFor({ view: 'read', bookId: bid }) : '#'
  const dlHref = bid ? `/api/public/download?book=${encodeURIComponent(bid)}` : '#'

  // 视图 SEO: TDK / canonical(与地址栏同口径) / Article JSON-LD(同上, 无需手动 memo)
  const chHref = fresh ? hrefFor({ view: 'read', chapterId: fresh.chapter.id }) : undefined
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const articleLd: Record<string, unknown>[] = fresh && chHref
    ? [{
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: fresh.chapter.title,
      name: fresh.chapter.title,
      isPartOf: { '@type': 'Book', name: fresh.book.name },
      author: { '@type': 'Person', name: fresh.book.author },
      inLanguage: 'zh-CN',
      wordCount: fresh.chapter.wordCount,
      url: `${origin}${chHref}`,
    }]
    : []
  useSiteSEO({
    title: fresh ? seoTitle(site, 'read', { ...siteVars(site), book: fresh.book.name, author: fresh.book.author, chapter: fresh.chapter.title, words: fmtWan(fresh.chapter.wordCount) }) : `阅读 - ${site.name}`,
    description: fresh ? seoDesc(site, 'read', { ...siteVars(site), book: fresh.book.name, chapter: fresh.chapter.title, intro: `${fresh.book.name} ${fresh.chapter.title} 在线阅读，${fmtWan(fresh.chapter.wordCount)}。` }) : undefined,
    keywords: (fresh && fresh.book.keywords) || site.keywords,
    canonicalPath: chHref,
    site,
    jsonLd: articleLd,
  })

  // 章节加载: setState 放在 then/catch 回调, alive 守卫防止卸载后写入
  useEffect(() => {
    const cid = chapterId
    if (!cid) return
    let alive = true
    fetchChapter(cid)
      .then((d) => {
        if (!alive) return
        setSt({ cid, data: d })
        setErrSt(null)
        window.scrollTo(0, 0)
      })
      .catch((e: Error) => {
        if (alive) setErrSt({ cid, msg: e.message || '章节加载失败' })
      })
    return () => { alive = false }
  }, [chapterId])

  // 阅读设置 → <html style>/<body 背景>: 壳(IjjLayout)的挂载 effect 在子组件 effect 之后执行且整体
  // 覆写 <html style>, 故延后一拍(微任务)应用; 卸载时还原默认纸白(主题 5), 避免残留到其它视图。
  useEffect(() => {
    let alive = true
    void Promise.resolve().then(() => { if (alive) applyReadTheme(theme, size, FAMILIES[familyId].value) })
    return () => {
      alive = false
      applyReadTheme(THEME_DEFAULT, FS_DEFAULT, FAMILIES['1'].value)
    }
  }, [theme, size, familyId])

  // 键盘 ←/→ 翻页(源站 document.onkeydown=pageEvent; 表单控件聚焦时不拦截, 保证滑块方向键可用)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(t.tagName)) return
      if (e.key === 'ArrowLeft' && prevPage) { e.preventDefault(); navigate(prevPage) }
      else if (e.key === 'ArrowRight' && nextPage) { e.preventDefault(); navigate(nextPage) }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [prevPage, nextPage, navigate])

  // 回顶部按钮(a#btn.is-visible): 跟随滚动显隐
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 0)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // 双击滚屏: 正文区双击开始/再次双击停止; 速度 1~10 档(spVal 像素/60ms), 触底自动停止
  const scrolling = auto !== null && auto.cid === chapterId
  useEffect(() => {
    if (!scrolling) return
    const timer = window.setInterval(() => {
      const doc = document.documentElement
      if (window.innerHeight + window.scrollY >= doc.scrollHeight - 1) { setAuto(null); return }
      window.scrollBy(0, spVal)
    }, 60)
    return () => window.clearInterval(timer)
  }, [scrolling, spVal])

  // 字体颜色下拉: 点击面板外 / Esc 关闭(源站靠 hover, 触屏无 hover, 补齐)
  useEffect(() => {
    if (!ysOpen) return
    const onDown = (e: PointerEvent) => {
      if (ysRef.current && !ysRef.current.contains(e.target as Node)) setYsOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setYsOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [ysOpen])

  if (!chapterId) {
    return <div className="view_top"><div>缺少章节参数。</div></div>
  }
  if (!ch || !bk) {
    return <div className="view_top"><div role="status">{err || '正在加载章节…'}</div></div>
  }

  // ---- 派生值(仅在数据就绪分支使用) ----
  const paperStyle: CSSProperties = { background: `${theme.paper} !important` }
  const contentStyle: CSSProperties = { color: ink.rgb, fontSize: `${size}px !important` }
  const fsPct = ((size - FS_MIN) / (FS_MAX - FS_MIN)) * 100
  const spPct = ((spVal - 1) / 9) * 100
  const rMax = Math.max(1, total || idx)
  const rCur = drag === null ? idx : drag
  const rPct = rMax > 1 ? ((rCur - 1) / (rMax - 1)) * 100 : 100

  // 进度滑块: 拖动中只改显示值, 松手(onPointerUp / 方向键抬起)再按目录 idx→id 跳章
  const commitPage = () => {
    const v = drag
    setDrag(null)
    if (v === null || v === idx) return
    const c = cat.chapters.find((x) => x.idx === v)
    if (c) navigate({ view: 'read', bookId: bid, chapterId: c.id })
  }
  const onDblClick = () => {
    const sel = window.getSelection()
    if (sel) sel.removeAllRanges()
    const cid = chapterId || ''
    setAuto((v) => (v && v.cid === cid ? null : { cid }))
  }

  const homeCh = firstCh && firstCh.idx !== idx ? firstCh : null
  const endCh = lastCh && lastCh.idx !== idx ? lastCh : null
  const idxText = total > 0 ? `${idx}/${total}` : String(idx)

  return (
    <>
      {/* 章节完整性提示(采集端 checktxt 标记透出, 与通用阅读器同口径) */}
      <ChapterStatusNotice chapterId={ch.id} contentStatus={ch.contentStatus} />
      {/* 阅读设置栏 */}
      <div className="view_top">
        <div className={`sk_gb${moreOpen ? ' is-more-open' : ''}`} style={{ zIndex: 1 }} data-toolbar-v2="1">
          <div className="sk_wz read-top-row">
            <span className="read-ctl-group read-grp-bg">
              <b>背景</b>
              <span id="skbglist">
                {THEME_SWATCH_ORDER.map((id) => {
                  const t = themeOf(id)
                  return (
                    <a
                      key={id}
                      title={t.name}
                      className={`c c${id}${t.id === bgId ? ' is-active' : ''}`}
                      href="#"
                      onClick={(e) => { e.preventDefault(); setBgId(t.id) }}
                    />
                  )
                })}
              </span>
            </span>
            <button type="button" className="read-more-btn" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
              <span>更多</span><span className="read-more-ico" aria-hidden="true">▾</span>
            </button>
          </div>
          <div className="read-extra-panel">
            <span className="read-ctl-group read-grp-size">
              <b>字号</b>
              <span id="fonts" className="fs-slider">
                <span className="fs-a fs-a-sm" aria-hidden="true">A</span>
                <span className="fs-track">
                  <input
                    type="range" id="fs-range" min={FS_MIN} max={FS_MAX} step={1} value={size}
                    aria-label="字号" aria-valuetext={`${size}像素`}
                    style={{ ['--fs-p' as string]: `${fsPct}%` }}
                    onChange={(e) => setSize(Number(e.target.value))}
                  />
                </span>
                <span className="fs-a fs-a-lg" aria-hidden="true">A</span>
                <output id="fs-val" htmlFor="fs-range">{size}</output>
              </span>
            </span>
            <div id="yanse" ref={ysRef} onMouseLeave={() => setYsOpen(false)}>
              <span className="read-ctl-group read-grp-family">
                <b>字体</b>
                <select id="ffamily" value={familyId} onChange={(e) => setFamilyId(pickId(e.target.value, FAMILY_IDS, '1'))}>
                  {FAMILY_IDS.map((id) => <option key={id} value={id}>{FAMILIES[id].label}</option>)}
                </select>
              </span>
              <span className="read-ctl-group read-grp-color" onMouseEnter={() => setYsOpen(true)}>
                <b>字体颜色</b>
                <input name="" type="text" id="x_menu" readOnly value={ink.label} onFocus={() => setYsOpen(true)} onClick={() => setYsOpen((v) => !v)} />
              </span>
              <ul id="ys_menu" style={{ display: ysOpen ? 'block' : 'none' }} onMouseEnter={() => setYsOpen(true)}>
                {COLOR_IDS.map((id) => (
                  <li key={id} id={INKS[id].li} value={INKS[id].label}>
                    <a href="#" onClick={(e) => { e.preventDefault(); setColorId(id); setYsOpen(false) }}>{INKS[id].label}</a>
                  </li>
                ))}
              </ul>
              <span className="read-ctl-group read-grp-scroll">
                <b>双击滚屏</b>
                <span className="sp-ctl">
                  <button type="button" className="sp-btn" aria-haspopup="true" aria-expanded={spOpen} title="调整滚屏速度" onClick={() => setSpOpen((v) => !v)}>
                    <span className="sp-ico" aria-hidden="true">⇕</span>
                    <b className="sp-val">{spVal}</b>
                  </button>
                  <span className="sp-pop" hidden={!spOpen}>
                    <span className="sp-lab">快</span>
                    <span className="sp-rail">
                      <input
                        type="range" id="scrolltime" min={1} max={10} step={1} value={spVal}
                        aria-label="滚屏速度" aria-orientation="vertical"
                        style={{ ['--sp-p' as string]: `${spPct}%` }}
                        onChange={(e) => setSpVal(Number(e.target.value))}
                      />
                    </span>
                    <span className="sp-lab">慢</span>
                  </span>
                </span>
              </span>
              <span className="read-scroll-tip">(再次双击停止滚屏)</span>
            </div>
          </div>
        </div>
      </div>

      {/* 标题 */}
      <div className="view_t" style={paperStyle}>
        <h1>{ch.title}  《{bk.name}》</h1>
        <div className="view_intro">{introParts.join(' · ')}</div>
      </div>

      {/* 广告位: 章节标题下方 */}
      <div style={paperStyle}>
        <AdSlot slot="read_top" className="py-1" />
      </div>

      {/* 正文 */}
      <div className="view_content" style={paperStyle} onDoubleClick={onDblClick}>
        <div id="view_content_txt" style={contentStyle}>
          {paras.length === 0 ? (
            <p>本章内容暂未采集完成，请稍后刷新或从目录阅读其他章节。</p>
          ) : (
            <>
              {paras.slice(0, midIdx).map((p, i) => (i === 0 ? <p key={i} style={{ textIndent: 0 }}>{p}</p> : <p key={i}>{p}</p>))}
              {/* 广告位: 正文中部(段落二分插入) */}
              <AdSlot slot="read_mid" className="my-4" />
              {paras.slice(midIdx).map((p, i) => <p key={i + midIdx}>{p}</p>)}
            </>
          )}
        </div>
      </div>

      {/* 广告位: 正文末尾(翻页条之前) */}
      <div style={paperStyle}>
        <AdSlot slot="read_bottom" className="py-1" />
      </div>

      {/* 翻页 + 进度 + 小提示 */}
      <div className="view_page" style={paperStyle}>
        <div className="vp-pc">
          <a href={indexHref} onClick={go({ view: 'read', bookId: bid })}>章节目录</a>
          {NBSP4}
          {homeCh ? <a href={hrefFor({ view: 'read', bookId: bid, chapterId: homeCh.id })} onClick={go({ view: 'read', bookId: bid, chapterId: homeCh.id })}>首页</a> : '首页'}
          {NBSP2}
          {idxText}
          {NBSP2}
          {prevId && prevPage ? (<><a href={hrefFor(prevPage)} onClick={go(prevPage)}>←</a>{NBSP2}</>) : null}
          {'→'}
          {NBSP2}
          {nextId && nextPage ? <a href={hrefFor(nextPage)} onClick={go(nextPage)}>下一页</a> : null}
          {NBSP4}
          {endCh ? <a href={hrefFor({ view: 'read', bookId: bid, chapterId: endCh.id })} onClick={go({ view: 'read', bookId: bid, chapterId: endCh.id })}>尾页</a> : '尾页'}
        </div>
        <div className="vp-mob">
          <a href={prevPage ? hrefFor(prevPage) : '#'} onClick={prevPage ? go(prevPage) : no}>上一页</a>
          <a href={indexHref} onClick={go({ view: 'read', bookId: bid })}>章节目录</a>
          <a href={nextPage ? hrefFor(nextPage) : '#'} onClick={nextPage ? go(nextPage) : no}>下一页</a>
        </div>
        <div className="r-prog">
          <input
            type="range" id="rPage" min={1} max={rMax} step={1} value={rCur}
            aria-label="阅读进度，拖动跳页"
            style={{ background: `linear-gradient(to right, var(--accent) 0, var(--accent) ${rPct}%, var(--line) ${rPct}%, var(--line) 100%)` }}
            onChange={(e) => setDrag(Number(e.target.value))}
            onPointerUp={commitPage}
            onKeyUp={commitPage}
          />
          <span id="rPageTxt">{drag !== null && drag !== idx ? `松手跳到第 ${drag} 页` : total > 0 ? `第 ${idx} / ${total} 页` : `第 ${idx} 页`}</span>
        </div>
        <div className="view_tips" style={paperStyle}>
          <b>小提示：</b>如您觉着本文好看，可以通过<span className="vt-pc">键盘上的方向键←或→快捷地打开</span><span className="vt-mob">手指左右划动屏幕快捷地打开</span>上一页、下一页继续在线阅读。<br />
          也可下载<a href={dlHref}>{bk.name}</a>到您的看书设备，以获得更快更好的阅读体验！遇到空白章节或是缺章乱码等请<a href="#" onClick={no}>反馈问题</a>，谢谢！
        </div>
      </div>

      {/* 正文页页脚(源站正文页自带, 与首页 footer.foot 不同) */}
      <div className="footer">
        <div className="foot_nav">
          <a href="#" onClick={no}>关于我们</a>{' - '}<a href="#" onClick={no}>网站帮助</a>{' - '}<a href="#" onClick={no}>版权声明</a>{' - '}<a href="#" onClick={no}>友情连接</a>{' - '}<a href="/sitemap.xml" target="_blank" rel="noopener noreferrer">网站地图</a>
        </div>
        <div className="copyright">
          {siteTitle}所收录的《{bk.name}》TXT下载和在线阅读都属本站网友的个人上传行为，如侵犯您的权益，敬请来信告知，我们将在24小时内删除您的作品！<br />
          Copyright © {siteTitle} All Rights Reserved.
        </div>
      </div>
      <a
        id="btn" className={`btn${showTop ? ' is-visible' : ''}`} href="#" title="返回顶部"
        onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
      >
        返回顶部
      </a>
    </>
  )
}
