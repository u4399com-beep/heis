// ============================================================
// 搜索视图 — 搜索框 + 主题化结果列表 + 相关词 + 搜索历史下拉
// 搜索历史 (Task 8-B): localStorage `heis:search-history`, 最多 10 条, 去重, 最新在前;
// 输入框聚焦且无文字时下拉展示最近搜索, 失焦(延迟 150ms 容忍点击)或有文字时收起。
// ============================================================
'use client'

import { useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { Search, X } from 'lucide-react'
import { fetchSearch } from './data'
import type { SearchData } from './types'
import { usePublic, viewToUrl, siteParamFor } from './ctx'
import { siteKeywordList, useSiteSEO, withAlpha, siteVars, seoTitle, seoDesc } from './seo'
import { EmptyState, ErrorState, TagCloud } from './bits'
import { AdSlot } from './AdSlot'
import { ThemeBookList } from './BookCard'

const SEARCH_HISTORY_KEY = 'heis:search-history'
const SEARCH_HISTORY_MAX = 10
/** 失焦后延迟关闭下拉, 给点击历史项的 onClick 留出触发时间 */
const BLUR_CLOSE_DELAY_MS = 150

/** 从 localStorage 读搜索历史; SSR 与异常一律返回空数组 */
function readSearchHistory(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    return arr.filter((x): x is string => typeof x === 'string').slice(0, SEARCH_HISTORY_MAX)
  } catch {
    return []
  }
}

export function SearchView({ q }: { q?: string }) {
  const { site, sites, theme, navigate } = usePublic()
  const v = theme.vars
  const [input, setInput] = useState(q || '')
  const [data, setData] = useState<SearchData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // 搜索历史 (Task 8-B): mount 即从 localStorage 读初值 (与 ReadView 同款 SSR-safe 模式,
  // SSR 侧 window 未定义返回空数组, 客户端首渲读 localStorage; 下拉默认关闭无 hydration 冲突)
  const [history, setHistory] = useState<string[]>(readSearchHistory)
  // 下拉展示开关: 仅 input 聚焦 + 输入框空 + 有历史时为真
  const [historyOpen, setHistoryOpen] = useState(false)
  const blurTimerRef = useRef<number | null>(null)

  // props变化时的状态调整 — 渲染期同步（React官方推荐模式）
  const [prevQ, setPrevQ] = useState(q)
  if (prevQ !== q) {
    setPrevQ(q)
    setInput(q || '')
    setData(null)
    setError('')
    setLoading(!!q)
  }

  // 历史变化立即写回 localStorage (隐私模式 try/catch 兜底); 纯外部副作用, 无 setState
  useEffect(() => {
    try {
      window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history))
    } catch {
      /* 隐私模式 / 配额满 → 静默 */
    }
  }, [history])

  // 清理失焦定时器, 避免组件卸载后回调误触发 setState
  useEffect(() => {
    return () => {
      if (blurTimerRef.current) window.clearTimeout(blurTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!q) return
    let alive = true
    fetchSearch(q)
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
  }, [q])

  // 触发搜索: 推入搜索历史 (去重 + 最新在前 + 限 10 条), 再 navigate
  // 注: SearchView 的 React key 仅基于 site.id (PublicSite renderView), 不含 q;
  // 否则每次搜索词变化都会卸载+重挂 SearchView, 内部 state (history) 被新实例从 localStorage
  // 重新读为空数组, setHistory 被卸载丢弃, 搜索历史永远写不进去。
  const startSearch = (word: string) => {
    const w = word.trim()
    if (w) {
      setHistory((prev) => [w, ...prev.filter((x) => x !== w)].slice(0, SEARCH_HISTORY_MAX))
    }
    setHistoryOpen(false)
    navigate({ view: 'search', q: w })
  }

  // 历史项点击: 填入 + 立即搜索 + 关闭下拉
  const onHistoryClick = (keyword: string) => {
    if (blurTimerRef.current) {
      window.clearTimeout(blurTimerRef.current)
      blurTimerRef.current = null
    }
    setInput(keyword)
    startSearch(keyword)
  }

  // 历史项删除: 阻止冒泡避免触发行点击, 从 state 中过滤掉该项
  const onHistoryRemove = (e: ReactMouseEvent, keyword: string) => {
    e.stopPropagation()
    setHistory((prev) => prev.filter((x) => x !== keyword))
  }

  // 清空历史
  const onHistoryClear = () => setHistory([])

  // 输入框聚焦: 取消任何挂起的失焦关闭, 空输入时展开下拉
  const onInputFocus = () => {
    if (blurTimerRef.current) {
      window.clearTimeout(blurTimerRef.current)
      blurTimerRef.current = null
    }
    if (!input) setHistoryOpen(true)
  }

  // 输入框失焦: 延迟关闭, 给点击历史项的 onClick 留出触发窗口
  const onInputBlur = () => {
    blurTimerRef.current = window.setTimeout(() => setHistoryOpen(false), BLUR_CLOSE_DELAY_MS)
  }

  // 输入变化: 即时更新 + 有文字收下拉 / 无文字且聚焦时展开
  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value
    setInput(val)
    if (val) setHistoryOpen(false)
  }

  // canonical/搜索目标地址按站点伪静态风格生成(与地址栏一致; 超长 q 自动回退查询串);
  // 旧拼法固定 /?view=search&q=.. 会与伪静态地址栏不一致 → 收录双地址
  const style = site.pseudoStatic || 'query'
  const searchCanonical = viewToUrl({ view: 'search', q: q || undefined }, siteParamFor(sites, site), style)
  useSiteSEO({
    title: q ? seoTitle(site, 'search', { ...siteVars(site), q }) : `搜索 - ${site.name}`,
    description: q ? seoDesc(site, 'search', { ...siteVars(site), q }) : `${site.name}站内搜索，支持书名/作者/关键词检索`,
    keywords: q ? `${q},${site.keywords}`.replace(/,+$/, '') : site.keywords,
    // 搜索结果页对搜索引擎无独立价值，统一 noindex 防止低质索引
    robots: 'noindex,follow',
    canonicalPath: searchCanonical,
    site,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'SearchResultsPage',
        name: q ? `搜索 ${q}` : '站内搜索',
        url: `${typeof window !== 'undefined' ? window.location.origin : ''}/?view=search&q=${encodeURIComponent(q || '')}&site=${site.id}`,
      },
    ],
  })

  // 下拉仅在「聚焦 + 输入空 + 有历史」时可见
  const showHistoryDropdown = historyOpen && !input && history.length > 0

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      {/* 大搜索框 + 搜索历史下拉 (Task 8-B) */}
      <form
        className="relative mx-auto flex max-w-xl items-center gap-2"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          startSearch(input)
        }}
      >
        <div
          className="flex w-full items-center gap-2 px-4 py-2.5"
          style={{ background: v.surface, border: `1px solid ${v.border}`, borderRadius: v.radius, boxShadow: v.cardShadow === 'none' ? undefined : v.cardShadow }}
        >
          <Search className="h-4 w-4 shrink-0" style={{ color: v.primary }} aria-hidden />
          <input
            value={input}
            onChange={onInputChange}
            onFocus={onInputFocus}
            onBlur={onInputBlur}
            placeholder="输入书名 / 作者 / 关键词"
            className="w-full bg-transparent text-sm outline-none placeholder:opacity-60"
            style={{ color: v.text }}
            aria-label="搜索关键词"
            autoComplete="off"
            autoFocus={!q}
            maxLength={100}
          />
          {input && (
            <button type="button" onClick={() => setInput('')} aria-label="清空输入" style={{ color: v.textMuted }}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
        <button
          type="submit"
          className="shrink-0 px-5 py-2.5 text-sm font-bold transition-opacity hover:opacity-85"
          style={{ background: v.primary, color: v.primaryText, borderRadius: v.radius }}
        >
          搜索
        </button>

        {/* 搜索历史下拉 (Task 8-B): 聚焦 + 空输入 + 有历史时显示, 绝对定位浮在输入框下方 */}
        {showHistoryDropdown && (
          <div
            className="absolute left-0 right-14 top-full z-50 mt-1 rounded-md border border-border bg-popover p-2 shadow-lg max-h-80 overflow-y-auto"
            role="listbox"
            aria-label="最近搜索"
          >
            <p className="px-2 py-1 text-xs font-medium text-muted-foreground">最近搜索</p>
            <ul role="presentation">
              {history.map((kw) => (
                <li key={kw}>
                  <div
                    role="option"
                    aria-selected={false}
                    onClick={() => onHistoryClick(kw)}
                    className="flex items-center justify-between px-2 py-1.5 hover:bg-accent rounded-sm cursor-pointer text-sm"
                    style={{ color: v.text }}
                  >
                    <span className="min-w-0 flex-1 truncate">{kw}</span>
                    <button
                      type="button"
                      onClick={(e) => onHistoryRemove(e, kw)}
                      aria-label={`删除搜索历史 ${kw}`}
                      className="ml-2 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
                      tabIndex={-1}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={onHistoryClear}
              className="mt-1 block w-full px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
              aria-label="清空全部搜索历史"
            >
              清空历史
            </button>
          </div>
        )}
      </form>

      {/* 空态提示 + 热词 */}
      {!q && (
        <div className="pt-12">
          <p className="mb-4 text-center text-sm" style={{ color: v.textMuted }}>试试这些热门搜索词</p>
          <TagCloud tags={siteKeywordList(site)} align="center" />
          <EmptyState text="输入关键词开始搜索" hint="支持书名、作者、简介与关键词匹配" />
        </div>
      )}

      {/* 结果 */}
      {q && (
        <div className="pt-8">
          {error ? (
            <ErrorState message="搜索失败" detail={error} />
          ) : (
            <>
              <div className="mb-4 flex items-center justify-between">
                <h1 className="text-base font-bold" style={{ color: v.text, fontFamily: v.titleFont }}>
                  “{q}” 的搜索结果
                  {!loading && data && <span className="ml-2 text-xs font-normal" style={{ color: v.textMuted }}>共 {data.books.length} 本</span>}
                </h1>
              </div>
              <ThemeBookList books={data?.books || []} loading={loading} />

              {/* 广告位: 侧栏竖幅(单栏布局下置于结果尾部, 不挤占首屏结果) */}
              {!loading && data && data.books.length > 0 && <AdSlot slot="list_sidebar" className="mt-6" />}

              {/* 相关搜索词 */}
              {!loading && data && data.relatedTags.length > 0 && (
                <section className="pt-10" aria-label="相关搜索词">
                  <h2 className="mb-3 text-sm font-bold tracking-widest" style={{ color: v.text }}>相关搜索词</h2>
                  <div className="flex flex-wrap gap-2">
                    {data.relatedTags.map((t) => (
                      <button
                        key={`${t.tag}-${t.bookId}`}
                        type="button"
                        onClick={() => navigate({ view: 'keyword', tag: t.tag })}
                        className="rounded-full px-3 py-1.5 text-xs transition-opacity hover:opacity-80"
                        style={{ background: withAlpha(v.primary, theme.dark ? 0.16 : 0.08), color: v.primary, border: `1px solid ${withAlpha(v.primary, 0.35)}` }}
                        aria-label={`查看关键词 ${t.tag}`}
                      >
                        {t.tag}
                        <span className="ml-1 opacity-60">{t.bookName}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {!loading && data && !data.books.length && (
                <EmptyState text={`没有找到与“${q}”相关的书籍`} hint="试试相关搜索词，或更换关键词" />
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
