// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 首页
// 结构/class 名与源站实测 HTML 逐节点一致(scripts/ijjxsxzw-snapshot/home/home_outline.txt):
//   div.wrap
//     main.layout
//       section
//         article.panel.latest-upload.latest-upload-expand   最新上传(今日 +N / lu-tabs / 双栏 lines / 展开更多)
//         article.panel.hw-panel                              版主推荐(hw-tabs / hw-grid × 6 hw-card)
//         article.panel.latest-upload.hh-period-panel.hh-v3b  分类热门(分类 tab × 周期 tab /
//                                                               hh-board: 领奖台 3 卡 + hh-rest-grid 4~12 + 完整热榜)
//         article.panel.bl-panel                              专题书单(bl-grid × 3 bl-card 五封面拼贴)
//       aside
//         article.panel.rank × 2                             24小时热榜 / 一周热榜(book_r + lines)
//         article.panel                                       热门作者(body.tags)
//     section.hero                                           数据统计(h2 + p + kpi × 4)
// 样式: public/ijj.css + public/ijj-home.css(源站原文)。
// 数据绑定: 最新上传=按更新时间; 双热榜=24h(更新)/一周(字数); 分类热门=各分类按更新;
// 版主推荐=各分类有封面书; 专题书单=书籍最多的 3 个分类; 作者=书库作者聚合。
// 源站的会员社区区块(今日已签到/书友动态)无真实数据, 不渲染占位假数据。
// ============================================================
'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePublic, viewToUrl, siteParamFor } from '../public/ctx'
import { fetchBooks, fetchCategories, type BooksData } from '../public/data'
import { coverSrc, useSiteSEO, siteVars, seoTitle, seoDesc } from '../public/seo'
import type { BookItem, CategoryItem } from '../public/types'
import { catClass, fmtWan, relTime } from './tokens'
import { AdSlot } from '../public/AdSlot'

const LU_VISIBLE = 16
const CAT_TABS = 6

function todayCount(books: BookItem[]): number {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  return books.filter((b) => (new Date(b.updatedAt || 0).getTime() || 0) >= start.getTime()).length
}

export function IjjHome() {
  const { site, sites, navigate } = usePublic()
  const [latest, setLatest] = useState<BooksData | null>(null)
  const [week, setWeek] = useState<BookItem[]>([])
  const [cats, setCats] = useState<CategoryItem[]>([])
  const [catsLoaded, setCatsLoaded] = useState(false)
  const [luTab, setLuTab] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [hwTab, setHwTab] = useState('')
  const [hhCat, setHhCat] = useState('')
  const [hhPeriod, setHhPeriod] = useState('today')
  const [hhBoards, setHhBoards] = useState<Record<string, BookItem[]>>({})
  const [hhNote, setHhNote] = useState('')

  // 首屏数据: 最新 60 本 + 一周热榜(字数) + 分类
  useEffect(() => {
    let alive = true
    fetchBooks({ site: site.id, sort: 'latest', page: 1, size: 60 })
      .then((d) => { if (alive) setLatest(d) })
      .catch(() => { if (alive) setLatest({ total: 0, page: 1, size: 60, books: [] }) })
    fetchBooks({ site: site.id, sort: 'words', page: 1, size: 12 })
      .then((d) => { if (alive) setWeek(d.books) })
      .catch(() => {})
    fetchCategories()
      .then((l) => {
        if (!alive) return
        setCats(l)
        setCatsLoaded(true)
        setHhCat(l[0]?.id || '')
        setHwTab(l[0]?.id || '')
      })
      .catch(() => { if (alive) setCatsLoaded(true) })
    return () => { alive = false }
  }, [site.id])

  // 分类热门: 按「分类 × 周期」拉取(缓存), 周期 → 排序口径(今日/昨日=更新时间, 本周/本月=字数)
  useEffect(() => {
    if (!hhCat) return
    let alive = true
    const sort = hhPeriod === 'week' || hhPeriod === 'month' ? 'words' : 'latest'
    fetchBooks({ site: site.id, cat: hhCat, sort, page: 1, size: 12 })
      .then((d) => {
        if (!alive) return
        setHhBoards((m) => ({ ...m, [`${hhCat}|${hhPeriod}`]: d.books }))
        const t = new Date()
        const pad = (n: number) => String(n).padStart(2, '0')
        setHhNote(`${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`)
      })
      .catch(() => { /* 保持空态 */ })
    return () => { alive = false }
  }, [hhCat, hhPeriod, site.id])

  const books = latest?.books || []
  const tabCats = cats.slice(0, CAT_TABS)
  const hhBoard = hhBoards[`${hhCat}|${hhPeriod}`] || null
  const today = todayCount(books)

  // 最新上传: lu-tabs 按分类过滤; 前 16 条可见, 其余折叠(展开更多)
  const luTabs = useMemo(() => [{ id: '', name: '全部' }, ...cats.slice(0, 7)], [cats])
  const luBooks = useMemo(
    () => (luTab ? books.filter((b) => b.categoryId === luTab || b.category === cats.find((c) => c.id === luTab)?.name) : books),
    [books, luTab, cats],
  )

  // 版主推荐: 当前分类 tab 下有封面的书(最多 6)
  const hwBooks = useMemo(() => {
    const c = cats.find((x) => x.id === hwTab)
    const pool = c ? books.filter((b) => b.categoryId === c.id || b.category === c.name) : books
    const withCover = pool.filter((b) => coverSrc(b.cover))
    return withCover.slice(0, 6)
  }, [books, hwTab, cats])

  // 专题书单: 书籍最多的 3 个分类, 封面取该分类下已加载的书(最多 5 张)
  const booklists = useMemo(() => {
    const byCat = new Map<string, BookItem[]>()
    for (const b of [...books, ...week]) {
      const k = b.category || ''
      if (!k) continue
      const arr = byCat.get(k) || []
      if (!arr.some((x) => x.id === b.id)) arr.push(b)
      byCat.set(k, arr)
    }
    return [...byCat.entries()]
      .filter(([, arr]) => arr.filter((b) => coverSrc(b.cover)).length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 3)
      .map(([name, arr]) => ({
        name,
        catId: arr[0]?.categoryId || cats.find((c) => c.name === name)?.id || '',
        covers: arr.filter((b) => coverSrc(b.cover)).slice(0, 5),
        count: cats.find((c) => c.name === name)?._count?.books || arr.length,
      }))
  }, [books, week, cats])

  // 热门作者: 书库作者聚合(按收录数)
  const authors = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of [...books, ...week]) if (b.author) m.set(b.author, (m.get(b.author) || 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16)
  }, [books, week])

  const go = (p: Parameters<typeof navigate>[0]) => (e: React.MouseEvent) => { e.preventDefault(); navigate(p) }
  const bookHref = (b: BookItem) => viewToUrl({ view: 'book', bookId: b.id }, siteParamFor(sites, site), site.pseudoStatic)

  // 数据统计(公开可得的真值): 在架书籍 / 分类数 / 收录字数(近期更新) / 作者数(书库聚合)
  const totalWords = useMemo(() => [...books, ...week].reduce((s, b) => s + (b.wordCount || 0), 0), [books, week])
  const authorCount = useMemo(() => new Set([...books, ...week].map((b) => b.author).filter(Boolean)).size, [books, week])

  // 首页 SEO: 站点 TDK + WebSite/SearchAction(与 SSR 口径一致; 伪静态默认站省略 ?site=)
  const style = site.pseudoStatic || 'query'
  const siteParam = siteParamFor(sites, site)
  const homeCanonical = viewToUrl({ view: 'home' }, siteParam, style)
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  useSiteSEO({
    title: seoTitle(site, 'home', siteVars(site)),
    description: seoDesc(site, 'home', siteVars(site)),
    keywords: site.keywords || '小说,在线阅读',
    canonicalPath: homeCanonical,
    site,
    jsonLd: useMemo(
      () => [
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: site.name,
          url: `${origin}/`,
          description: site.description,
          inLanguage: 'zh-CN',
          potentialAction: {
            '@type': 'SearchAction',
            target: `${origin}${viewToUrl({ view: 'search', q: '{search_term_string}' }, siteParam, style).replace(encodeURIComponent('{search_term_string}'), '{search_term_string}')}`,
            'query-input': 'required name=search_term_string',
          },
        },
      ],
      [site.id, site.name, site.description, siteParam, style],
    ),
  })

  if (!latest) {
    return (
      <main className="layout">
        <section>
          <div className="panel" style={{ padding: '28px 16px', color: 'var(--muted)', textAlign: 'center' }}>正在载入书库…</div>
        </section>
        <aside></aside>
      </main>
    )
  }

  return (
    <>
      <main className="layout">
        <section>
          {/* 广告位: 首页主视觉下方 */}
          <div style={{ margin: '14px 0' }}><AdSlot slot="home_hero" /></div>

          {/* 阅读历史面板: 源站为 JS 驱动的隐藏面板(#hcPanel), 无记录时不显示 */}
          <article className="panel hc-panel" id="hcPanel" hidden style={{ marginBottom: 14 }}>
            <div className="body">
              <div className="hc-hd">你最近读过的书，点一下接着前处读</div>
              <div className="hc-list" id="hcList"></div>
            </div>
          </article>

          {/* 最新上传 */}
          <article className="panel latest-upload latest-upload-expand" data-today-count={today}>
            <h3 className="latest">
              <span className="lu-title-l">最新上传<span className="lu-today-badge">今日 +{today}</span></span>
            </h3>
            <div className="lu-bar">
              <div className="lu-tabs" role="tablist" aria-label="最新上传分类">
                {luTabs.map((t, i) => (
                  <span key={t.id || 'all'} style={{ display: 'contents' }}>
                    {i === 2 ? <span className="lu-vsep" aria-hidden="true"></span> : null}
                    <button type="button" className={`lu-tab${luTab === t.id ? ' on' : ''}`} role="tab" aria-selected={luTab === t.id} onClick={() => { setLuTab(t.id); setExpanded(false) }}>{t.name}</button>
                  </span>
                ))}
              </div>
            </div>
            <div className="body gird2">
              {luBooks.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--muted)', fontSize: 14 }}>本分类暂无书籍</p>
              ) : (
                <ul className="lines lines-books lines-books-2col">
                  {luBooks.map((b, i) => (
                    <li key={b.id} data-id={b.id} className={i >= LU_VISIBLE && !expanded ? 'latest-upload-hidden' : undefined}>
                      <span className="line-main">
                        <span className={`cat ${catClass(b.category)}`}>{b.category || '其它'}</span>
                        <a href={bookHref(b)} onClick={go({ view: 'book', bookId: b.id })}>{b.name}</a>
                        <span className="author">{b.author}</span>
                      </span>
                      <span className="date">{relTime(b.updatedAt) === '今日' ? <span className="new lu-today">今日</span> : relTime(b.updatedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {/* 折叠态显示「展开更多」, 展开态显示「收起」(源站同款两按钮切换) */}
            {!expanded && luBooks.length > LU_VISIBLE && (
              <div className="latest-upload-more-wrap">
                <button type="button" className="latest-upload-more" onClick={() => setExpanded(true)}>展开更多（余 {luBooks.length - LU_VISIBLE} 本）</button>
              </div>
            )}
            {expanded && luBooks.length > LU_VISIBLE && (
              <div className="latest-upload-more-wrap">
                <button type="button" className="lu-collapse" onClick={() => setExpanded(false)}>收起</button>
              </div>
            )}
          </article>

          {/* 版主推荐 */}
          <article className="panel hw-panel" style={{ marginTop: 14 }}>
            <h3>
              版主推荐
              <span className="hw-tabs" role="tablist" aria-label="版主推荐分类">
                {tabCats.map((c) => (
                  <button key={c.id} type="button" className={`hw-tab${hwTab === c.id ? ' on' : ''}`} role="tab" aria-selected={hwTab === c.id} onClick={() => setHwTab(c.id)}>{c.name}</button>
                ))}
              </span>
            </h3>
            <div className="body">
              {hwBooks.length === 0 ? (
                <div className="hw-empty">本分类暂无带封面的推荐书籍</div>
              ) : (
                <div className="hw-grid">
                  {hwBooks.map((b) => (
                    <a key={b.id} className="hw-card" href={bookHref(b)} onClick={go({ view: 'book', bookId: b.id })}>
                      <div className="hw-cv"><img src={coverSrc(b.cover) || undefined} alt={`${b.name}封面`} loading="lazy" /></div>
                      <b>{b.name}</b>
                      <span className="hw-au">{b.author} · {b.category} · {fmtWan(b.wordCount)}</span>
                      <div className="hw-tags">
                        <span>{b.category || '小说'}</span>
                        <span>{b.status === 'completed' ? '完结' : '连载'}</span>
                      </div>
                      <p>{(b.intro || '').slice(0, 60)}</p>
                    </a>
                  ))}
                </div>
              )}
            </div>
          </article>

          {/* 分类热门 */}
          <article className="panel latest-upload hh-period-panel hh-v3b" style={{ marginTop: 14 }}>
            <div className="hh-head">
              <div className="hh-head-l">
                <h3>分类热门</h3>
                {tabCats.length > 0 && (
                  <span className="hh-cat-tabs" role="tablist" aria-label="分类热门大类">
                    {tabCats.map((c) => (
                      <button key={c.id} type="button" className={hhCat === c.id ? 'on' : ''} data-cat={c.id} role="tab" aria-selected={hhCat === c.id} onClick={() => setHhCat(c.id)}>{c.name}</button>
                    ))}
                  </span>
                )}
              </div>
              <div className="hh-head-r">
                <span className="hh-period-tabs" role="group" aria-label="下载排行时间范围">
                  <button type="button" className={hhPeriod === 'today' ? 'on' : ''} data-period="today" aria-pressed={hhPeriod === 'today'} onClick={() => setHhPeriod('today')}>今日</button>
                  <button type="button" className={hhPeriod === 'yesterday' ? 'on' : ''} data-period="yesterday" aria-pressed={hhPeriod === 'yesterday'} onClick={() => setHhPeriod('yesterday')}>昨日</button>
                  <button type="button" className={hhPeriod === 'week' ? 'on' : ''} data-period="week" aria-pressed={hhPeriod === 'week'} title="本周一至今" onClick={() => setHhPeriod('week')}>本周</button>
                  <button type="button" className={hhPeriod === 'month' ? 'on' : ''} data-period="month" aria-pressed={hhPeriod === 'month'} title="本月1日至今" onClick={() => setHhPeriod('month')}>本月</button>
                </span>
                {hhNote && <small className="hm-sub hh-period-note">更新于 {hhNote}</small>}
              </div>
            </div>
            <div className="hh-period-message" role="status" aria-live="polite"></div>
            <div className="body hh-period-body">
              {catsLoaded && tabCats.length === 0 ? (
                <div className="hw-empty">暂无分类</div>
              ) : !hhBoard ? (
                <div className="hw-empty">榜单载入中…</div>
              ) : hhBoard.length === 0 ? (
                <div className="hw-empty">本分类暂无书籍</div>
              ) : (
                <div className="hh-board">
                  <div className="hh-podium">
                    {hhBoard.slice(0, 3).map((b, i) => (
                      <a key={b.id} className={`hh-pcard hh-r${i + 1}`} href={bookHref(b)} onClick={go({ view: 'book', bookId: b.id })}>
                        <span className={`hh-pbadge hh-rk-${i + 1}`}>TOP {i + 1}</span>
                        <span className="hh-pcv"><img src={coverSrc(b.cover) || undefined} alt={`${b.name}封面`} loading="lazy" /></span>
                        <span className="hh-pinfo">
                          <b>{b.name}</b>
                          <span className="hh-pau">{b.author} · {b.category} · {fmtWan(b.wordCount)}</span>
                          <span className="hh-ptags"><span>{b.category || '小说'}</span><span>{b.status === 'completed' ? '完结' : '连载'}</span></span>
                          <span className="hh-phook">{(b.intro || '').replace(/\s+/g, ' ').slice(0, 20)}</span>
                        </span>
                      </a>
                    ))}
                  </div>
                  <ul className="hh-rest-grid">
                    {hhBoard.slice(3, 12).map((b, i) => (
                      <li key={b.id}>
                        <span className="hh-rk">{i + 4}</span>
                        <span className={`cat ${catClass(b.category)}`}>{b.category || '其它'}</span>
                        <a href={bookHref(b)} onClick={go({ view: 'book', bookId: b.id })}>{b.name}</a>
                        <span className="author">{b.author}</span>
                      </li>
                    ))}
                    <li className="hh-rest-more">
                      <a className="hh-more-inline" href="#" onClick={go({ view: 'category', cat: cats.find((c) => c.id === hhCat)?.name })}>查看完整{cats.find((c) => c.id === hhCat)?.name || ''}热榜 ›</a>
                    </li>
                  </ul>
                </div>
              )}
            </div>
          </article>

          {/* 广告位: 首页信息流插卡(榜单与书单之间) */}
          <div style={{ margin: '14px 0' }}><AdSlot slot="home_feed" /></div>

          {/* 专题书单 */}
          <article className="panel bl-panel" style={{ marginTop: 14 }}>
            <h3>专题书单<small className="hm-sub"><a href="#" onClick={go({ view: 'home' })}>全部书单 ›</a></small></h3>
            <div className="body">
              {booklists.length === 0 ? (
                <div className="hw-empty">书单生成中…</div>
              ) : (
                <div className="bl-grid">
                  {booklists.map((bl) => (
                    <a key={bl.name} className="bl-card" href="#" onClick={go({ view: 'category', cat: bl.name })}>
                      <div className="bl-covers">
                        {bl.covers.map((b) => <img key={b.id} loading="lazy" src={coverSrc(b.cover) || undefined} alt={`${b.name}封面`} />)}
                      </div>
                      <b>{bl.name}精选书单</b>
                      <p>{bl.count}本{bl.name}小说，在线阅读与TXT下载。</p>
                    </a>
                  ))}
                </div>
              )}
            </div>
          </article>
        </section>

        <aside>
          {/* 24小时热榜(按更新) */}
          <article className="panel rank" style={{ marginTop: 14 }}>
            <h3>24小时热榜</h3>
            <div className="body">
              {books[0] && (
                <div className="book_r">
                  <a href={bookHref(books[0])} onClick={go({ view: 'book', bookId: books[0].id })}><img src={coverSrc(books[0].cover) || undefined} alt={`${books[0].name}封面`} /></a>
                  <h4><span className="badge">新</span><a href={bookHref(books[0])} onClick={go({ view: 'book', bookId: books[0].id })}>{books[0].name}</a></h4>
                  <div className="meta">{books[0].author} · {books[0].category} · {fmtWan(books[0].wordCount)}</div>
                  <div className="desc">{(books[0].intro || '').replace(/\s+/g, ' ').slice(0, 26)}..</div>
                </div>
              )}
              <ul className="lines">
                {books.slice(1, 11).map((b, i) => (
                  <li key={b.id}><span className="no">{i + 2}</span><a href={bookHref(b)} title={b.name} onClick={go({ view: 'book', bookId: b.id })}>{b.name}</a><span className="date">{b.author}</span></li>
                ))}
              </ul>
            </div>
          </article>

          {/* 一周热榜(按字数) */}
          <article className="panel rank" style={{ marginTop: 14 }}>
            <h3>一周热榜</h3>
            <div className="body">
              {week[0] && (
                <div className="book_r">
                  <a href={bookHref(week[0])} onClick={go({ view: 'book', bookId: week[0].id })}><img src={coverSrc(week[0].cover) || undefined} alt={`${week[0].name}封面`} /></a>
                  <h4><a href={bookHref(week[0])} onClick={go({ view: 'book', bookId: week[0].id })}>{week[0].name}</a></h4>
                  <div className="meta">{week[0].author} · {week[0].category} · {fmtWan(week[0].wordCount)}</div>
                  <div className="desc">{(week[0].intro || '').replace(/\s+/g, ' ').slice(0, 26)}..</div>
                </div>
              )}
              <ul className="lines">
                {week.slice(1, 11).map((b, i) => (
                  <li key={b.id}><span className="no">{i + 2}</span><a href={bookHref(b)} title={b.name} onClick={go({ view: 'book', bookId: b.id })}>{b.name}</a><span className="date">{b.author}</span></li>
                ))}
              </ul>
            </div>
          </article>

          {/* 热门作者 */}
          <article className="panel" style={{ marginTop: 14 }}>
            <h3>热门作者</h3>
            <div className="body tags">
              {authors.map(([name]) => (
                <a key={name} href="#" title={name} onClick={go({ view: 'search', q: name })}>{name}</a>
              ))}
            </div>
          </article>
        </aside>
      </main>

      {/* 数据统计 */}
      <section className="hero">
        <h2>数据统计</h2><small>数据每30分钟更新</small>
        <p>{site.description || '每天更新热门小说，覆盖穿越、重生、都市、玄幻等主流分类；支持在线阅读与TXT免费下载。'}</p>
        <div className="kpi">
          <div className="item"><div className="num">{latest.total}部</div><div className="txt">在架电子书</div></div>
          <div className="item"><div className="num">{fmtWan(totalWords)}</div><div className="txt">近期更新收录字数</div></div>
          <div className="item"><div className="num">{cats.length}类</div><div className="txt">书库分类</div></div>
          <div className="item"><div className="num">{authorCount}人</div><div className="txt">书库作者</div></div>
        </div>
      </section>
    </>
  )
}
