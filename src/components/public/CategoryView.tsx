// ============================================================
// 分类视图 — 分类书籍列表（复用主题化列表/卡片）+ 分页 + 排序/状态筛选
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fetchBooks, fetchCategories, type BooksData } from './data'
import { usePublic, viewToUrl, siteParamFor } from './ctx'
import { useSiteSEO, siteVars, seoTitle, seoDesc } from './seo'
import { ErrorState, Sk } from './bits'
import { Pagination } from './Pagination'
import { AdSlot } from './AdSlot'
import { ThemeBookList } from './BookCard'

type SortMode = 'latest' | 'words'
type StatusMode = 'all' | 'ongoing' | 'completed' | 'unknown'

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'latest', label: '最新' },
  { value: 'words', label: '字数最多' },
]
const STATUS_OPTIONS: { value: StatusMode; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'ongoing', label: '连载中' },
  { value: 'completed', label: '已完结' },
  { value: 'unknown', label: '未知' },
]

/** URL → sort: 仅 'words' 视为合法非默认值, 其余一律回落 'latest' */
function readSortFromUrl(): SortMode {
  if (typeof window === 'undefined') return 'latest'
  const s = new URLSearchParams(window.location.search).get('sort')
  return s === 'words' ? 'words' : 'latest'
}

/** URL → status: 白名单匹配, 非法值回落 'all' */
function readStatusFromUrl(): StatusMode {
  if (typeof window === 'undefined') return 'all'
  const s = new URLSearchParams(window.location.search).get('status')
  return (['all', 'ongoing', 'completed', 'unknown'] as const).includes(s as StatusMode)
    ? (s as StatusMode)
    : 'all'
}

export function CategoryView({ cat, page }: { cat?: string; page: number }) {
  const { site, sites, theme, navigate } = usePublic()
  const v = theme.vars
  const [data, setData] = useState<BooksData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [catName, setCatName] = useState('')
  // 初始为默认值(SSR + 客户端首帧一致, 避免 hydration mismatch), 挂载后再从 URL 同步
  const [sort, setSort] = useState<SortMode>('latest')
  const [status, setStatus] = useState<StatusMode>('all')
  // 推迟首抓: 等 URL 同步完成后再触发 fetchBooks, 避免默认值/URL 值双抓
  const [synced, setSynced] = useState(false)
  const listKey = `${site.id}|${cat || ''}|${page}|${sort}|${status}`
  const [prevKey, setPrevKey] = useState(listKey)
  if (prevKey !== listKey) {
    setPrevKey(listKey)
    setData(null)
    setError('')
    setLoading(true)
    setCatName('') // 同步清除上一分类的名称，避免闪烁旧分类名
  }
  const label = !cat ? '全部分类' : catName || '分类书籍'

  // 挂载后从 URL 同步 sort/status (避免 SSR 阶段读 window 导致 hydration mismatch)
  // + 监听 popstate: 浏览器前进/后退时重新从 URL 反解 (ctx.parseView 不解析 sort/status,
  //   公共 ctx 仅同步 view/cat/page, 故此处自行监听)
  // 注: 用 setTimeout(0) 推迟到 effect 后再 setState, 避免 React 19 lint
  // "set-state-in-effect" 与首渲染同步 setState 触发级联重渲染
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSort(readSortFromUrl())
      setStatus(readStatusFromUrl())
      setSynced(true)
    }, 0)
    const onPop = () => {
      setSort(readSortFromUrl())
      setStatus(readStatusFromUrl())
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('popstate', onPop)
    }
  }, [])

  // URL 持久化: sort/status 变更或 cat/page 变更(navigate 后)时, 把 sort/status 写回 URL
  // (ViewParams 类型未含 sort/status, viewToUrl 序列化时会丢; 故在每次相关字段变更后用
  //  replaceState 修补当前 URL, 不污染历史栈 —— pushState 已由 navigate 触发, 此处只补字段)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const sp = new URLSearchParams(window.location.search)
    if (sort === 'words') sp.set('sort', 'words')
    else sp.delete('sort')
    if (status !== 'all') sp.set('status', status)
    else sp.delete('status')
    const nextSearch = sp.toString()
    // 保留当前 pathname: 伪静态风格下分类视图地址是 /category/xx.html 形态(视图与
    // 分类在路径里, 查询串只有 sort/status/page), 原先硬拼 /?.. 会把地址栏改写成
    // 无 view/cat 的查询串 → 刷新/popstate 丢失分类。query 风格 pathname 为 /, 行为不变
    const next = window.location.pathname + (nextSearch ? `?${nextSearch}` : '')
    const cur = window.location.pathname + window.location.search
    if (next !== cur) {
      window.history.replaceState(null, '', next)
    }
  }, [sort, status, cat, page])

  useEffect(() => {
    if (!synced) return
    let alive = true
    fetchBooks({
      site: site.id,
      cat,
      page,
      size: 24,
      sort,
      status: status === 'all' ? undefined : status,
    })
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
  }, [site.id, cat, page, sort, status, synced])

  useEffect(() => {
    if (!cat) return
    let alive = true
    fetchCategories()
      .then((list) => {
        if (!alive) return
        setCatName(list.find((c) => c.id === cat)?.name || '分类书籍')
      })
      .catch(() => {
        if (alive) setCatName('分类书籍')
      })
    return () => {
      alive = false
    }
  }, [cat])

  const onSortChange = (s: string) => {
    setSort(s as SortMode)
    // 排序变化应重置回第 1 页, 否则当前页可能因数据集变化而越界
    if (page > 1) navigate({ view: 'category', cat, page: 1 })
  }
  const onStatusChange = (s: string) => {
    setStatus(s as StatusMode)
    if (page > 1) navigate({ view: 'category', cat, page: 1 })
  }
  const onPageChange = (p: number) => {
    navigate({ view: 'category', cat, page: p })
    // sort/status 在 navigate 之后由上面的 useEffect 追加到 URL
  }

  // canonical 按站点伪静态风格生成(与地址栏一致); sort/status 为客户端筛选态仍以查询串追加
  const catCanonical = (() => {
    const base = viewToUrl({ view: 'category', cat: cat || undefined, page }, siteParamFor(sites, site), site.pseudoStatic || 'query')
    const extra = new URLSearchParams()
    if (sort === 'words') extra.set('sort', 'words')
    if (status !== 'all') extra.set('status', status)
    const qs = extra.toString()
    return qs ? `${base}${base.includes('?') ? '&' : '?'}${qs}` : base
  })()
  useSiteSEO({
    title: seoTitle(site, 'category', { ...siteVars(site), cat: label }),
    description: seoDesc(site, 'category', { ...siteVars(site), cat: label }),
    keywords: `${label},${label}小说,${site.keywords}`.replace(/,+$/, ''),
    // 首页与 page=1 共享同一 canonical，避免重复收录
    canonicalPath: catCanonical,
    site,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${label} - ${site.name}`,
        url: `${typeof window !== 'undefined' ? window.location.origin : ''}/?view=category&cat=${cat || ''}&site=${site.id}`,
        isPartOf: { '@type': 'WebSite', name: site.name },
      },
    ],
  })

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span
          className="flex h-10 w-10 items-center justify-center"
          style={{ background: v.surface, border: `1px solid ${v.border}`, borderRadius: v.radius, color: v.primary }}
          aria-hidden
        >
          <FolderOpen className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-black" style={{ color: v.text, fontFamily: v.titleFont }}>{label}</h1>
          <p className="text-xs" style={{ color: v.textMuted }}>
            {loading ? '加载中' : `共 ${data?.total ?? 0} 本 · 第 ${data?.page ?? page} 页`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sort} onValueChange={onSortChange}>
            <SelectTrigger size="sm" aria-label="排序方式" className="min-w-[7rem]">
              <SelectValue placeholder="排序" />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={onStatusChange}>
            <SelectTrigger size="sm" aria-label="连载状态筛选" className="min-w-[7rem]">
              <SelectValue placeholder="状态" />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {error ? (
        <ErrorState message="分类列表加载失败" detail={error} />
      ) : (
        <>
          <ThemeBookList books={data?.books || []} loading={loading} />
          {!loading && data && (
            <Pagination
              page={data.page}
              total={data.total}
              size={data.size}
              onPage={onPageChange}
              center
            />
          )}
          {/* 广告位: 侧栏竖幅(单栏布局下置于列表尾部, 不挤占首屏书列表) */}
          {!loading && data && data.books.length > 0 && <AdSlot slot="list_sidebar" className="mt-6" />}
          {loading && <Sk className="mx-auto mt-4 h-9 w-64" />}
        </>
      )}
    </div>
  )
}
