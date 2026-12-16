// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 分类列表页(/txt/{slug}/) + 站内搜索结果页(/search/result-{id}-0.html)
// 结构/class 名与源站实测 HTML 逐节点一致(scripts/ijjxsxzw-snapshot/category/category.html
// 与 search/search.html 的 main 部分): 两种页面共用 main.layout > div.cenMain + aside 骨架,
// 搜索头/页脚由 IjjLayout 渲染, 样式由壳按视图注入 ijj.css + ijj-category.css / ijj-search.css,
// 本文件不含任何自写样式; 源站 HTML 上的 inline style(padding:0 19px / margin-top:14px /
// 只看新书橙色 / 今日热搜) 原样保留。
// 分类页(q 为空):
//   div.cenMain
//     div.articleInfo > h1                       {分类}电子书下载(按人气 tab: {分类}下载排行)
//     div.body.filters.lp-s2                     lp-s2-topbar: lp-s2-tabs(最新上传/按人气 + 禁用 tab) +
//                                                 lp-s2-selects(大小/时间/年份 三下拉); row.lp-s2-row.lp-sdrow(时代不限);
//                                                 row.lp-s2-row.lp-tagrow(题材 chips → 本站分类)
//     div.catalog                                div.listbg × 10(封面 + 状态/收藏 + 分类标签 + 标题 + 时间 chip +
//                                                 m-card-sub 移动端信息 + 简介 + mainGreen 元信息 + 阅读开头)
//     div.body > div.pager                       共 N 页 | 页码 | 上一页/下一页/尾页 | form.pager-jump
//   aside
//     article.panel.rank                         昨日热门{分类}小说下载(ul.lines 1~10)
//     article.panel(style margin-top:14px)      热门作者(body.tags)
//     article.panel(style margin-top:14px)      相关分类(ul.lines)
// 搜索页(q 有值):
//   div.cenMain
//     div.searchTitle                            h1 搜索含有 span.new{q} 的相关记录约有 N 条 + a.qs-scta 求书入口
//     #searchTop > form#search_download           sso_select_bg2 / sso_select_bg3 / sso_input / sso_button
//     #searchList.catalog                        div.listbg.m-has-cat(mark.search-hit 高亮 + m-left-cat)
//     div.pager                                  结果超过一页时同分类页分页
//   aside
//     article.panel                              大家都在搜(.sr-hot 1~10)
//     article.panel(style margin-top:14px)      分类导航(ul.lines)
// 数据绑定(本站无人气/收藏/推荐/题材/文件大小/上传者等统计, 一律用本站真实等价数据, 不造假):
//   tab: 最新上传=sort latest; 按人气=sort words(字数口径, 文案保留); 按收藏/按推荐/只看新书 无对应数据 →
//   渲染为禁用(无 href + aria-disabled), 不参与切换; 三下拉与时代行仅保留「不限」(无对应筛选不造假);
//   题材 chips = 本站分类(最多 10, 当前分类高亮, 点击切分类);
//   文件大小 = 字数 fmtWan; 上传用户 = 作者; 收藏按钮视觉保留无操作; 时间 chip: 分类页 relTime + 「上传」
//   (24 小时内 span.new / 其余 span.old), 搜索页 YYYY-MM-DD(span.old);
//   「阅读开头」→ 目录页(read 视图, 不带章节); 标题/封面 → 书籍页;
//   aside: 昨日热门 = 同分类按字数前 10; 热门作者 = 当前列表作者去重(≤10, 点击按作者搜索);
//   相关分类 = 其它分类(≤6); 大家都在搜 = 站内下拉词(无数据回退 FALLBACK_HOT_WORDS); 分类导航 = 本站分类。
// SEO: 搜索页 noindex,follow + SearchResultsPage; 分类页 CollectionPage; useSiteSEO 单次调用, 字段按 q/cat 分支取值。
// ============================================================
'use client'

import { Fragment, useEffect, useMemo, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { usePublic, viewToUrl, siteParamFor, type ViewParams } from '../public/ctx'
import { fetchBooks, fetchSuggestTags } from '../public/data'
import { coverSrc, fmtDate, useSiteSEO, siteVars, seoTitle, seoDesc } from '../public/seo'
import type { BookItem } from '../public/types'
import { FALLBACK_HOT_WORDS, fmtWan, relTime, useIjjCategories } from './tokens'

/** 每页条数(源站分类页列表 10 条) */
const PAGE_SIZE = 10
/** 页码最多显示 10 个(与源站首页码 1~10 一致), 其余以 … 省略 */
const PAGER_MAX = 10
/** 题材 chips(本站分类)最多 10 个 */
const CHIP_MAX = 10
const RELATED_MAX = 6
const AUTHOR_MAX = 10
const NAV_MAX = 18
/** 列表简介截断长度(源站列表简介约 130 字 + …) */
const INTRO_MAX = 120

type Sort = 'latest' | 'words'

/** 列表态: key 为拉取时的 site|视图|分类|关键词|排序|页码, 与当前 key 不一致即视为过期(不在 effect 里同步重置) */
interface ListState { key: string; total: number; books: BookItem[]; failed?: boolean }
interface RankState { key: string; books: BookItem[] }

/** 简介 → 单行截断 */
function clipIntro(intro?: string | null): string {
  const s = (intro || '').replace(/\s+/g, ' ').trim()
  return s.length > INTRO_MAX ? s.slice(0, INTRO_MAX) + '…' : s
}

/** 写作进度文案(源站仅 已完结/连载中 两种) */
function statusText(s?: string | null): string {
  return s === 'completed' ? '已完结' : '连载中'
}

/** 时间 chip: 分类页相对时间(24 小时内 → new, 其余 old), 搜索页 YYYY-MM-DD(old) */
function timeChip(b: BookItem, absolute: boolean): { text: string; isNew: boolean } {
  if (absolute) return { text: fmtDate(b.updatedAt), isNew: false }
  const r = relTime(b.updatedAt)
  return { text: r, isNew: r === '今日' || r.endsWith('小时前') }
}

/** 关键词高亮(源站 mark.search-hit), 不区分大小写 */
function highlight(text: string, q: string): ReactNode[] {
  if (!text || !q) return [text]
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    out.push(<mark key={`m${last}`} className="search-hit">{m[0]}</mark>)
    last = at + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** 分页窗口: 最多 PAGER_MAX 个页码(前 7 页/末 7 页连续, 中间首尾固定 + 当前页居中, 其余以 gap 省略) */
function pageItems(cur: number, total: number): (number | 'gap')[] {
  if (total <= PAGER_MAX) return Array.from({ length: total }, (_, i) => i + 1)
  if (cur <= PAGER_MAX - 3) return Array.from({ length: PAGER_MAX }, (_, i) => i + 1)
  if (cur >= total - (PAGER_MAX - 4)) return Array.from({ length: PAGER_MAX }, (_, i) => total - PAGER_MAX + 1 + i)
  const mid = PAGER_MAX - 2
  const start = cur - Math.floor(mid / 2) + 1
  const out: (number | 'gap')[] = [1, 'gap']
  for (let i = 0; i < mid; i++) out.push(start + i)
  out.push('gap', total)
  return out
}

/** 列表项(分类页/搜索页同款行结构; search=true 时为搜索结果卡片) */
interface RowProps {
  b: BookItem
  search: boolean
  q: string
  hrefOf: (p: ViewParams) => string
  go: (p: ViewParams) => (e: MouseEvent) => void
}

function ListRow({ b, search, q, hrefOf, go }: RowProps) {
  const cover = coverSrc(b.cover)
  const done = b.status === 'completed'
  const tc = timeChip(b, search)
  const progress = statusText(b.status)
  const intro = clipIntro(b.intro)
  const bookNav: ViewParams = { view: 'book', bookId: b.id }
  const readNav: ViewParams = { view: 'read', bookId: b.id }
  const authorNav: ViewParams = { view: 'search', q: b.author }
  const catNav: ViewParams = { view: 'category', cat: b.category }
  return (
    <div className={search ? 'listbg m-has-cat' : 'listbg'} data-mcard-v1="1">
      <a className="img" href={hrefOf(bookNav)} title={b.name} onClick={go(bookNav)}>
        <img src={cover || undefined} width="112" height="154" alt={`《${b.name}》封面`} loading="lazy" />
      </a>
      <span className={done ? 'm-status-pill m-status-done' : 'm-status-pill m-status-ing'}>{progress}</span>
      {/* 收藏: 源站为登录会员书架功能, 本站无账号体系, 视觉保留无操作 */}
      <span className="fav-btn" data-id={b.id} title="加入书架">收藏</span>
      {!search && <span className="classname">{b.category || '小说'}</span>}
      <span className="title">
        <a href={hrefOf(bookNav)} title={b.name} onClick={go(bookNav)}>{search ? highlight(b.name, q) : b.name}</a>
      </span>
      <span className={tc.isNew ? 'new' : 'old'}><span className="oldDate">{tc.text}</span>上传</span>
      {/* 移动端两行信息(桌面隐藏, 源站同款两套并存) */}
      <div className="m-card-sub">
        <div className="m-sub-row1">
          <span className="m-sub-author"><small>作者：</small><a href={hrefOf(authorNav)} title={b.author} onClick={go(authorNav)}>{b.author}</a></span>
          <span className="m-sub-size">{fmtWan(b.wordCount)}</span>
        </div>
        <div className="m-sub-row2">
          <span className="m-sub-uploader"><small>用户：</small><a href={hrefOf(authorNav)} title={b.author} onClick={go(authorNav)}>{b.author}</a></span>
          <span className={tc.isNew ? 'm-sub-time is-new' : 'm-sub-time is-old'}><span className="oldDate">{tc.text}</span>上传</span>
        </div>
      </div>
      <div style={{ padding: '0 19px' }} className={search ? 'sr-intro m-card-intro' : 'm-card-intro'}>
        {search ? highlight(intro, q) : intro}
      </div>
      <div style={{ padding: '0 19px' }} className="m-card-meta">
        <span className="mainGreen">
          {/* 源站各项之间以空格分隔(行内 span 无外边距) */}
          <small>书籍作者：</small><a href={hrefOf(authorNav)} title={b.author} onClick={go(authorNav)}>{b.author}</a>
          {' '}
          {search && (
            <>
              <small>书籍分类：</small><a href={hrefOf(catNav)} className="sr-cls" onClick={go(catNav)}>{highlight(b.category || '', q)}</a>
              {' '}
            </>
          )}
          <small>文件大小：</small>{fmtWan(b.wordCount)}
          {' '}
          <small>写作进度：</small>{progress}
          {' '}
          <small>上传用户：</small><a href={hrefOf(authorNav)} title={b.author} onClick={go(authorNav)}>{b.author}</a>
          {' '}<a href={hrefOf(readNav)} onClick={go(readNav)}>阅读开头</a>
        </span>
      </div>
      {search && (
        <span className="m-left-cat"><a href={hrefOf(catNav)} className="sr-cls" onClick={go(catNav)}>{b.category}</a></span>
      )}
    </div>
  )
}

export function IjjCategory({ cat, q, page }: { cat?: string; q?: string; page?: number }) {
  const { site, sites, navigate } = usePublic()
  const cats = useIjjCategories()
  const [sort, setSort] = useState<Sort>('latest')
  const [data, setData] = useState<ListState | null>(null)
  const [hotList, setHotList] = useState<RankState | null>(null)
  const [hot, setHot] = useState<string[]>(FALLBACK_HOT_WORDS)

  const curPage = page || 1
  const isSearch = !!q
  const label = cat || '全部小说'
  // 分类名 → 分类ID(books API 的 cat 只接受 cuid): undefined=无分类条件; null=分类表未就绪或找不到 → 不请求
  const catId = useMemo<string | null | undefined>(() => {
    if (!cat) return undefined
    return cats.find((c) => c.name === cat)?.id ?? null
  }, [cats, cat])
  const dataKey = `${site.id}|${isSearch ? 's' : 'c'}|${catId ?? ''}|${q || ''}|${isSearch ? '' : sort}|${curPage}`
  const fresh = !!data && data.key === dataKey

  // 列表: 搜索(q 匹配书名/作者/关键词, 按更新) / 分类(按 tab 排序); 分类未就绪时不请求, 保持加载态
  useEffect(() => {
    if (catId === null) return
    let alive = true
    const key = dataKey
    fetchBooks({ site: site.id, cat: catId || undefined, q: isSearch ? q : undefined, sort: isSearch ? 'latest' : sort, page: curPage, size: PAGE_SIZE })
      .then((d) => { if (alive) setData({ key, total: d.total, books: d.books }) })
      .catch(() => { if (alive) setData({ key, total: 0, books: [], failed: true }) })
    return () => { alive = false }
  }, [dataKey, site.id, catId, q, isSearch, sort, curPage])

  // 分类页 aside: 昨日热门 = 同分类按字数前 10(本站无昨日下载统计, 以字数口径替代)
  useEffect(() => {
    if (isSearch || catId === null) return
    let alive = true
    const key = `${site.id}|${catId || ''}`
    fetchBooks({ site: site.id, cat: catId || undefined, sort: 'words', page: 1, size: PAGE_SIZE })
      .then((d) => { if (alive) setHotList({ key, books: d.books }) })
      .catch(() => { if (alive) setHotList({ key, books: [] }) })
    return () => { alive = false }
  }, [isSearch, site.id, catId])

  // 搜索页 aside: 大家都在搜 = 站内下拉词(无数据回退源站实测热词)
  useEffect(() => {
    if (!isSearch) return
    let alive = true
    fetchSuggestTags()
      .then((e) => { if (alive && e?.tags?.length) setHot(e.tags.slice(0, 10)) })
      .catch(() => { /* 保持兜底词 */ })
    return () => { alive = false }
  }, [isSearch])

  const books = fresh && data ? data.books : []
  const total = fresh && data ? data.total : 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const rank = hotList && hotList.key === `${site.id}|${catId ?? ''}` && !isSearch ? hotList.books : null

  // 题材 chips → 本站分类(最多 10; 当前分类不在前 10 时替换末位, 保证当前分类可见)
  const chips = useMemo(() => {
    const top = cats.slice(0, CHIP_MAX)
    if (!cat || cats.length === 0 || top.some((c) => c.name === cat)) return top
    const cur = cats.find((c) => c.name === cat)
    return cur ? [...top.slice(0, CHIP_MAX - 1), cur] : top
  }, [cats, cat])
  // 热门作者 = 当前列表作者去重(最多 10)
  const authors = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const b of books) {
      if (b.author && !seen.has(b.author)) { seen.add(b.author); out.push(b.author) }
      if (out.length >= AUTHOR_MAX) break
    }
    return out
  }, [books])
  // 相关分类 / 分类导航
  const related = useMemo(() => cats.filter((c) => c.name !== cat).slice(0, RELATED_MAX), [cats, cat])
  const navCats = cats.slice(0, NAV_MAX)

  const sp = siteParamFor(sites, site)
  const style = site.pseudoStatic
  const hrefOf = (p: ViewParams) => viewToUrl(p, sp, style)
  const go = (p: ViewParams) => (e: MouseEvent) => { e.preventDefault(); navigate(p) }
  const no = (e: MouseEvent) => e.preventDefault()
  const pageNav = (p: number): ViewParams => (isSearch ? { view: 'search', q, page: p } : { view: 'category', cat, page: p })
  const tabNav: ViewParams = { view: 'category', cat, page: 1 }
  const selfNav: ViewParams = { view: 'category', cat, page: curPage }

  // 切 tab: 排序为本组件状态(视图参数无 sort 字段); 非首页时回到第 1 页(源站 tab 链接均指向首页)
  const clickTab = (s: Sort) => (e: MouseEvent) => {
    e.preventDefault()
    setSort(s)
    if (curPage !== 1) navigate(tabNav)
  }
  // 切分类 chip: 回到第 1 页并恢复「最新上传」(源站分类链接落在默认列表)
  const clickChip = (name: string) => (e: MouseEvent) => {
    e.preventDefault()
    setSort('latest')
    navigate({ view: 'category', cat: name, page: 1 })
  }

  // 卡片内搜索表单: 非受控(key 随 q 重置), 提交时读取; 有关键词 → 搜索, 否则按所选分类进分类页
  const submitSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const kw = String(fd.get('keyboard') || '').trim()
    const scope = String(fd.get('classid') || '0')
    if (kw) navigate({ view: 'search', q: kw })
    else if (scope !== '0') navigate({ view: 'category', cat: scope })
  }
  // 跳页: 页码夹到 [1, 总页数]
  const submitJump = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const n = parseInt(String(new FormData(e.currentTarget).get('p') || ''), 10)
    if (!Number.isFinite(n) || n < 1) return
    const p = Math.min(n, totalPages)
    if (p !== curPage) navigate(pageNav(p))
  }

  // 视图 SEO(单次 hook 调用, 各字段按「搜索 / 分类」分支取值; 首载由 page.tsx SSR 产出, 此处保证 SPA 内切换后同步)
  const siteTitle = site.title || site.name
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const pageN = curPage > 1 ? curPage : undefined
  const listCanonical = viewToUrl(
    isSearch ? { view: 'search', q, page: pageN } : { view: 'category', cat, page: pageN },
    sp,
    style,
  )
  // SEO 预设合成(搜索/分类分支同 hook)
  const seoVars = isSearch
    ? { ...siteVars(site), q }
    : { ...siteVars(site), cat: label }
  useSiteSEO({
    title: isSearch
      ? (q ? seoTitle(site, 'search', seoVars) : `搜索 - ${site.name}`)
      : seoTitle(site, 'category', seoVars),
    description: isSearch
      ? seoDesc(site, 'search', seoVars)
      : seoDesc(site, 'category', seoVars),
    keywords: (isSearch ? `${q},${site.keywords}` : `${label},${label}小说,${site.keywords}`).replace(/,+$/, ''),
    robots: isSearch ? 'noindex,follow' : undefined,
    canonicalPath: listCanonical,
    site,
    jsonLd: isSearch
      ? [{
          '@context': 'https://schema.org',
          '@type': 'SearchResultsPage',
          name: `搜索 ${q}`,
          url: `${origin}${listCanonical}`,
        }]
      : [{
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: `${label} - ${siteTitle}`,
          url: `${origin}${listCanonical}`,
          isPartOf: { '@type': 'WebSite', name: site.name },
        }],
  })

  const items = pageItems(curPage, totalPages)
  // 列表态: 过期 → 载入中; 拉取失败(key 匹配且 failed) → 失败提示; 空 → 空态文案
  const failed = !!data && data.key === dataKey && data.failed === true
  const listState = !fresh
    ? <p role="status">列表载入中…</p>
    : failed
      ? <p role="status">列表加载失败，请稍后重试</p>
      : books.length === 0
        ? <p>{isSearch ? '没有搜索到相关的内容' : '暂无书籍'}</p>
        : books.map((b) => <ListRow key={b.id} b={b} search={isSearch} q={q || ''} hrefOf={hrefOf} go={go} />)
  const pager = totalPages > 1 ? (
    <>
      <span className="pager-total">共 {totalPages} 页</span>
      &nbsp;&nbsp;&nbsp;
      {curPage > 1 && (
        <Fragment>
          <a href={hrefOf(pageNav(curPage - 1))} onClick={go(pageNav(curPage - 1))}>上一页</a>
          &nbsp;
        </Fragment>
      )}
      {items.map((p, i) => (
        <Fragment key={typeof p === 'number' ? p : `gap${i}`}>
          {p === curPage ? (
            <b>{p}</b>
          ) : p === 'gap' ? (
            <span className="pager-total">…</span>
          ) : (
            <a href={hrefOf(pageNav(p))} onClick={go(pageNav(p))}>{p}</a>
          )}
          &nbsp;
        </Fragment>
      ))}
      {curPage < totalPages && (
        <Fragment>
          <a href={hrefOf(pageNav(curPage + 1))} onClick={go(pageNav(curPage + 1))}>下一页</a>
          &nbsp;
        </Fragment>
      )}
      <a href={hrefOf(pageNav(totalPages))} onClick={go(pageNav(totalPages))}>尾页</a>
      <form className="pager-jump" onSubmit={submitJump}>
        跳到 <input key={dataKey} type="number" name="p" min="1" max={totalPages} inputMode="numeric" aria-label="页码" /> 页 <button type="submit">跳转</button>
      </form>
    </>
  ) : null

  return (
    <main className="layout">
      <div className="cenMain">
        {isSearch ? (
          <>
            {/* 搜索结果标题 + 求书区入口(本站无求书区, 链接无操作) */}
            <div className="searchTitle">
              <h1>搜索含有<span className="new">{q}</span>的相关记录约有{fresh ? total : '…'}条</h1>
              <a className="qs-scta" href="#" onClick={no}>没找到想要的那本？<b>去求书区发个求书</b>，书友上传后会通知你 ›</a>
            </div>
            <div id="searchTop">
              <form id="search_download" name="search_download" autoComplete="off" onSubmit={submitSearch}>
                <div className="sso_select_bg2">
                  <div className="sso_select2">
                    <select name="classid" size={1} defaultValue="0" aria-label="选择类别">
                      <option value="0">类别不限</option>
                      {cats.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                    </select>
                  </div>
                </div>
                <div className="sso_select_bg3">
                  <div className="sso_select2">
                    <select name="show" size={1} defaultValue="title" aria-label="搜索范围">
                      <option value="title">书名作者</option>
                      <option value="intro">文案简介</option>
                    </select>
                  </div>
                </div>
                <div className="sso_input">
                  <input key={q} type="text" name="keyboard" placeholder="请输入关键字" size={12} defaultValue={q} autoComplete="off" />
                </div>
                <div className="sso_button">
                  <input name="Submit22" type="submit" value="搜索" />
                </div>
              </form>
            </div>
            <div id="searchList" className="catalog">{listState}</div>
            <div className="pager">{pager}</div>
          </>
        ) : (
          <>
            <div className="articleInfo"><h1>{sort === 'words' ? `${label}下载排行` : `${label}电子书下载`}</h1></div>
            <div className="body filters lp-s2">
              <div className="lp-s2-topbar">
                <div className="lp-s2-tabs">
                  <a href={hrefOf(tabNav)} className={sort === 'latest' ? 'on' : ''} onClick={clickTab('latest')}>最新上传</a>
                  <a href={hrefOf(tabNav)} className={sort === 'words' ? 'on' : ''} onClick={clickTab('words')}>按人气</a>
                  {/* 本站无收藏/推荐/新书统计: 禁用态(无 href), 不参与切换 */}
                  <a aria-disabled="true" title="本站暂无该项数据">按收藏</a>
                  <a aria-disabled="true" title="本站暂无该项数据">按推荐</a>
                  <a aria-disabled="true" title="本站暂无该项数据" style={{ color: '#d9822b' }}>只看新书</a>
                </div>
                <div className="lp-s2-selects">
                  {/* 本站无文件大小/上传时间/年份筛选: 仅保留「不限」选项, 不造假 */}
                  <select className="lp-s2-sel" aria-label="按文件大小筛选" defaultValue="0">
                    <option value="0">大小不限</option>
                  </select>
                  <select className="lp-s2-sel" aria-label="按上传时间筛选" defaultValue="0">
                    <option value="0">时间不限</option>
                  </select>
                  <select className="yr-sel lp-s2-sel" aria-label="按上传年份筛选" defaultValue="">
                    <option value="">选择年份</option>
                  </select>
                </div>
              </div>
              <div className="row lp-s2-row lp-sdrow">
                <a className="on" href={hrefOf(selfNav)} onClick={no}>时代不限</a>
              </div>
              <div className="row lp-s2-row lp-tagrow open">
                {chips.map((c, i) => (
                  <a key={c.id} href={hrefOf({ view: 'category', cat: c.name, page: 1 })} data-idx={i} className={c.name === cat ? 'on' : ''} onClick={clickChip(c.name)}>{c.name}</a>
                ))}
              </div>
            </div>
            <div className="catalog">{listState}</div>
            <div className="body">
              <div className="pager">{pager}</div>
            </div>
          </>
        )}
      </div>

      <aside>
        {isSearch ? (
          <>
            {/* 大家都在搜 */}
            <article className="panel">
              <h3>大家都在搜</h3>
              <div className="sr-hot">
                {hot.map((w, i) => (
                  <a key={w} href={hrefOf({ view: 'search', q: w })} data-k={w} onClick={go({ view: 'search', q: w })}><i>{i + 1}</i>{w}</a>
                ))}
              </div>
            </article>
            {/* 分类导航: 最新上传(全部) + 本站分类 */}
            <article className="panel" style={{ marginTop: 14 }}>
              <h3>分类导航</h3>
              <div className="body">
                <ul className="lines">
                  <li><a href={hrefOf({ view: 'category', cat: '' })} title="最近上传的电子书" onClick={go({ view: 'category', cat: '' })}>最新上传的电子书</a></li>
                  {navCats.map((c) => (
                    <li key={c.id}><a href={hrefOf({ view: 'category', cat: c.name })} title={`${c.name}电子书下载`} onClick={go({ view: 'category', cat: c.name })}>{c.name}</a></li>
                  ))}
                </ul>
              </div>
            </article>
          </>
        ) : (
          <>
            {/* 昨日热门{分类}小说下载(本站无昨日下载统计, 以字数口径前 10 替代) */}
            <article className="panel rank">
              <h3>昨日热门{label}下载</h3>
              <div className="body">
                {!rank ? (
                  <p>榜单载入中…</p>
                ) : rank.length === 0 ? (
                  <p>暂无榜单数据</p>
                ) : (
                  <ul className="lines">
                    {rank.map((r, i) => (
                      <li key={r.id}>
                        <span className="no">{i + 1}</span>
                        <a href={hrefOf({ view: 'book', bookId: r.id })} title={r.name} onClick={go({ view: 'book', bookId: r.id })}>{r.name}</a>
                        <span className="date">{r.author}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </article>
            {/* 热门作者 = 当前列表作者去重, 点击按作者搜索 */}
            {authors.length > 0 && (
              <article className="panel" style={{ marginTop: 14 }}>
                <h3>热门作者</h3>
                <div className="body tags">
                  {authors.map((a) => (
                    <a key={a} href={hrefOf({ view: 'search', q: a })} title={a} onClick={go({ view: 'search', q: a })}>{a}</a>
                  ))}
                </div>
              </article>
            )}
            {/* 相关分类 */}
            {related.length > 0 && (
              <article className="panel" style={{ marginTop: 14 }}>
                <h3>相关分类</h3>
                <div className="body">
                  <ul className="lines">
                    {related.map((c) => (
                      <li key={c.id}><a href={hrefOf({ view: 'category', cat: c.name })} title={`${c.name}电子书下载`} onClick={go({ view: 'category', cat: c.name })}>{c.name}</a></li>
                    ))}
                  </ul>
                </div>
              </article>
            )}
          </>
        )}
      </aside>
    </main>
  )
}
