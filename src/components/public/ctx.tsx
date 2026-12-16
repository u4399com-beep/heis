// ============================================================
// 前台站群上下文 — 主题 / 站点 / 站内导航
// ============================================================
'use client'

import { createContext, useContext } from 'react'
import type { ThemeDef } from '@/lib/crawl/themes'
import { matchPseudoPath, pseudoPathOf, pseudoParamOf, styleOf, PSEUDO_DEFAULT_ID, PSEUDO_PARAM_KEY, type PseudoViewKey } from '@/lib/pseudo-styles'
import type { SiteInfo } from './types'

export type PublicView = 'home' | 'book' | 'read' | 'search' | 'keyword' | 'category'

export interface ViewParams {
  view: PublicView
  bookId?: string
  chapterId?: string
  q?: string
  tag?: string
  cat?: string
  page?: number
  site?: string
}

export interface PublicCtxValue {
  site: SiteInfo
  sites: SiteInfo[]
  theme: ThemeDef
  embedMode: boolean
  /** 站内视图切换（onClick，不做整页跳转），自动同步查询串 */
  navigate: (p: ViewParams) => void
}

const PublicCtx = createContext<PublicCtxValue | null>(null)

export const PublicProvider = PublicCtx.Provider

export function usePublic(): PublicCtxValue {
  const v = useContext(PublicCtx)
  if (!v) throw new Error('PublicSite 上下文缺失')
  return v
}

/** 可选上下文（未挂 Provider 时返回 null，供加载外壳等场景兜底） */
export function usePublicOptional(): PublicCtxValue | null {
  return useContext(PublicCtx)
}

/**
 * 站点上下文能否由地址推断 → 伪静态地址可省略 ?site=，保持 /book/xx.html 干净形态:
 * - 默认站: 服务端解析链(显式 ?site= → 域名匹配 → 默认站)无参时回退到它
 * - 域名匹配当前 host 的站点: 生产环境各站绑定独立域名, 地址本身已定位站点
 * 仅用于伪静态风格; query 风格维持历史 URL 形态(canonical 零变化)。
 * popstate 无 site 参数时不切换站点(当前 siteId 保持), 与省略语义一致。
 */
export function isSiteImplicit(sites: SiteInfo[], id: string | undefined): boolean {
  if (!id) return false
  const s = sites.find((x) => x.id === id)
  if (!s) return false
  if (s.isDefault) return true
  return typeof window !== 'undefined' && s.domain === window.location.host
}

/**
 * 视图 canonical/JSON-LD 用站点参数: 伪静态风格且站点可由地址推断 → 空串(省略 ?site=),
 * 其余(含 query 风格)恒带 site id(维持历史 URL 形态)。与 viewToUrl 第二参同语义。
 */
export function siteParamFor(sites: SiteInfo[], site: SiteInfo): string {
  if ((site.pseudoStatic || 'query') !== 'query' && isSiteImplicit(sites, site.id)) return ''
  return site.id
}

/** PublicView → 伪静态视图键(home 无伪静态路径; keyword 的模板键为 tag) */
const PUBLIC_TO_PSEUDO: Record<PublicView, PseudoViewKey | null> = {
  home: null, book: 'book', read: 'read', search: 'search', keyword: 'tag', category: 'category',
}
/** 伪静态视图键 → PublicView(路径反解回前台视图) */
const PSEUDO_TO_PUBLIC: Record<PseudoViewKey, PublicView> = {
  book: 'book', read: 'read', category: 'category', tag: 'keyword', search: 'search',
}
/** 视图参数 → 该视图的主参数值 */
function mainValueOf(v: ViewParams): string | undefined {
  if (v.view === 'book') return v.bookId
  if (v.view === 'read') return v.chapterId
  if (v.view === 'category') return v.cat
  if (v.view === 'keyword') return v.tag
  if (v.view === 'search') return v.q
  return undefined
}

/** 页码钳制: 防深链/异常状态把 page 写成巨数(如 1e21)溢出到 URL */
function clampPage(p: number | undefined): number | undefined {
  if (!p || p <= 1) return undefined
  return Math.min(99999, Math.trunc(p))
}

/**
 * 视图参数 → 导航地址。pseudoStyle=站点伪静态风格 id(Site.pseudoStatic):
 * - 'query'(缺省/历史调用) → 原生查询串 /?view=book&id=xx&site=xx
 * - 其余风格 → 该风格的伪静态路径(/book/xx.html 等); site/page 仍以查询串附加在
 *   路径后(/book/xx.html?site=..&page=2), rewrite 原样透传;
 *   必需参数缺失(如 book 视图无 bookId)时该次导航回退查询串, 保证落在真实路由上;
 *   php 风格模板无路径参数, 主参数同样走查询串(/book.php?id=xx)
 * 溢出防护: q/tag/cat 的 encoded 路径段超长时 pseudoPathOf 返回 null, 自动回退
 * 查询串地址(真实路由可承载长参数); page 钉到 1..99999 防巨数溢出。
 */
export function viewToUrl(v: ViewParams, siteId: string, pseudoStyle?: string): string {
  const style = pseudoStyle || PSEUDO_DEFAULT_ID
  const extra = new URLSearchParams()
  if (siteId) extra.set('site', siteId)
  const pg = clampPage(v.page)
  if (pg) extra.set('page', String(pg))
  const extraQs = extra.toString()
  const pview = PUBLIC_TO_PSEUDO[v.view]
  if (style !== PSEUDO_DEFAULT_ID && pview) {
    // 首页(pview=null)不设伪静态路径: 应用约定 / 为后台入口, 前台首页统一 /?view=home
    const value = mainValueOf(v)
    const path = pseudoPathOf(style, pview, value)
    if (path) {
      // php 风格模板无路径参数 → 主参数以查询串附加(/book.php?id=xx); 值钉上限防溢出
      if (value && !pseudoParamOf(styleOf(style)[pview])) extra.set(PSEUDO_PARAM_KEY[pview], value.slice(0, 100))
      const qs = extra.toString()
      return qs ? `${path}?${qs}` : path
    }
  }
  // 原生查询串(query 风格 / 首页 / 缺参回退): 参数顺序与历史一致(view→id→chapter→q→tag→cat→page→site)
  const sp = new URLSearchParams()
  sp.set('view', v.view)
  if (v.bookId) sp.set('id', v.bookId)
  if (v.chapterId) sp.set('chapter', v.chapterId)
  if (v.q) sp.set('q', v.q.slice(0, 100))
  if (v.tag) sp.set('tag', v.tag.slice(0, 100))
  if (v.cat) sp.set('cat', v.cat.slice(0, 100))
  if (pg) sp.set('page', String(pg))
  if (siteId) sp.set('site', siteId)
  const qs = sp.toString()
  return qs ? `/?${qs}` : '/'
}

const VIEW_LIST: PublicView[] = ['home', 'book', 'read', 'search', 'keyword', 'category']

/**
 * 查询串 → 视图参数。传入 pathname 时先按伪静态路径反解(浏览器前进/后退与直达
 * 链接场景: rewrite 是服务端内部行为, 地址栏仍是 /book/xx.html 且查询串为空, 必须
 * 从路径取视图); 非伪静态路径(含 query 风格)回退查询串解析。
 * php 风格路径只定视图, 参数值在查询串(?id=xx 原样透传)。
 * 首载直达伪静态链接时视图参数由 SSR(page.tsx 搜索串)提供, 本函数只在 popstate
 * 与无 initialView 的兜底路径使用。
 */
export function parseView(search: string, pathname?: string): ViewParams {
  const sp = new URLSearchParams(search)
  const pageN = Number(sp.get('page')) || 1
  // 溢出防护: page 钉到 1..99999(与 viewToUrl 同口径), 搜索/标签/分类参数钉 100 字符
  const page = pageN > 0 ? Math.min(99999, pageN) : 1
  const site = sp.get('site') || undefined
  if (pathname) {
    const m = matchPseudoPath(pathname)
    if (m) {
      const key = m.key || PSEUDO_PARAM_KEY[m.view]
      const value = m.key ? m.value : (sp.get(key) || undefined)
      return {
        view: PSEUDO_TO_PUBLIC[m.view],
        bookId: m.view === 'book' ? value : undefined,
        chapterId: m.view === 'read' ? value : undefined,
        q: m.view === 'search' ? value : undefined,
        tag: m.view === 'tag' ? value : undefined,
        cat: m.view === 'category' ? value : undefined,
        page,
        site,
      }
    }
  }
  const raw = sp.get('view') || 'home'
  const view: PublicView = (VIEW_LIST as string[]).includes(raw) ? (raw as PublicView) : 'home'
  return {
    view,
    bookId: sp.get('id') || undefined,
    chapterId: sp.get('chapter') || undefined,
    q: (sp.get('q') || '').slice(0, 100) || undefined,
    tag: (sp.get('tag') || '').slice(0, 100) || undefined,
    cat: (sp.get('cat') || '').slice(0, 100) || undefined,
    page,
    site,
  }
}
