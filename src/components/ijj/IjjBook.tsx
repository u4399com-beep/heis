// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 书籍详情页(/txt/{id}.html)
// 结构/class 名与源站实测 HTML 逐节点一致(scripts/ijjxsxzw-snapshot/book/book.html):
//   main.layout
//     section
//       nav.bd-crumb                            首页 › 分类 › 书名
//       article.panel                            h3《书名》 + .body.detail 三列网格:
//                                                 .pic(封面 + a.copy-btn 加入收藏) /
//                                                 .kv(六行信息, 写作进度带 span.sfwj 徽章) /
//                                                 .author-side(h4 其它作品 + .classname + a 逐行)
//       article.panel.intro-panel(style margin-top) h3 内容简介 + .body > .desc > .mdi > .mdi-body
//                                                 + #aiReviewBox.ai-review-box(书友点评: 空态 + 我要点评/让AI点评)
//       article.panel(style margin-top)          h3 下载与说明(.dl-acts 两个 download-btn + .book-qa.in-dl 排雷问答)
//       article.panel.book-thanks                上传者说明行 + button.bt-cta 感谢 / 投喂
//       article.panel.lk-panel(style margin-top) h3 猜您喜欢 + .lk-grid 两列 a.lk-card(封面/书名/作者/简介/同类热门)
//     aside
//       article.panel.publisher-card             本书作者(源站为电子书发布者名片, 同 DOM)
//       article.panel.rank                       h3 热门{分类}小说下载 + small.hot-sub + ul.lines 1~12
//       article.panel(style margin-top)          h3 上下部翻页(上一本/下一本 + 返回列表)
// 由 IjjLayout 渲染在 div.wrap 内(搜索头/页脚由壳渲染; html[data-book-style=paper] + body.page-info)。
// 样式: public/ijj.css + public/ijj-book.css(源站原文), 本文件不含任何自写样式;
// 源站 HTML 上的 inline style(margin-top:14px) 原样保留。
// 数据绑定(本站无会员/上传者/AI 点评等社区数据, 一律用本站等价真实数据, 不造假):
//   .kv = 作者 / 分类 / 字数(fmtWan 口径替源站文件大小) / 写作进度(徽章 .sfwj) / 更新日期 / 全本免费;
//   加入收藏 / 排雷问答 chips / 感谢投喂 / 我要点评 / 让AI点评: 视觉保留, 点击无操作;
//   下载TXT → /api/public/download?book=(无成品时接口 404, 现有系统行为); 在线阅读全文 → 目录页(read 视图);
//   .author-side 其它作品 = 同作者其它书(空则「暂无」); 猜您喜欢 = 同分类按字数排除自身;
//   aside 发布者名片 → 本书作者卡片(头像=封面, 粉丝位=字数, 两按钮=按作者搜索);
//   热门{分类}小说下载 = 同分类按字数 1~12; 上下部翻页 = 该热门列表相邻两本 + 返回列表。
// ============================================================
'use client'

import { Fragment, useEffect, useState, type MouseEvent } from 'react'
import { usePublic, viewToUrl, siteParamFor, type ViewParams } from '../public/ctx'
import { fetchBook, fetchBooks } from '../public/data'
import { coverSrc, fmtDate, statusLabel, useSiteSEO, siteVars, seoTitle, seoDesc } from '../public/seo'
import type { BookDetail, BookItem } from '../public/types'
import { fmtWan } from './tokens'

/** 排雷问答快捷标签(源站实测文案) */
const QUICK_QA = ['结局是 HE 还是 BE？', '虐不虐？虐点在哪？', '男女主洁吗？', '有没有烂尾、太监？', '有没有雷点要注意？', '值得看吗？']

/**
 * 简介 → 段落(每段为行数组), 与源站 .mdi-body 口径一致: 空行分段; 段内换行保留为行,
 * 首行靠 p 的 text-indent 缩进, <br> 之后的行以 span.mdi-in 占位补 2em 缩进。
 */
function introParas(intro: string): string[][] {
  const out: string[][] = []
  let cur: string[] = []
  for (const raw of (intro || '').split(/\r\n|\n|\r/)) {
    const line = raw.trim()
    if (!line) {
      if (cur.length) { out.push(cur); cur = [] }
      continue
    }
    cur.push(line)
  }
  if (cur.length) out.push(cur)
  return out
}

/** 列表态: key 为拉取时的 site|bookId, 与当前 key 不一致即视为过期(不在 effect 里同步重置) */
interface ListState { key: string; books: BookItem[] }

/** lk-cv 角标文案(源站 em 显示写作进度; 状态未知时不渲染) */
function badgeOf(s?: string | null): string | null {
  if (s === 'completed') return '已完结'
  if (s === 'ongoing') return '连载中'
  return null
}

/** 粉丝槽位数值: 万/亿 口径的纯数字(单位另行展示) */
function fanNum(words?: number | null): string {
  const w = words || 0
  if (w >= 100000000) return (w / 100000000).toFixed(1).replace(/\.0$/, '')
  if (w >= 10000) return (w / 10000).toFixed(1).replace(/\.0$/, '')
  return String(w)
}
function fanUnit(words?: number | null): string {
  const w = words || 0
  return w >= 100000000 ? '亿' : w >= 10000 ? '万' : ''
}

export function IjjBook({ bookId }: { bookId?: string }) {
  const { site, sites, navigate } = usePublic()
  const [detail, setDetail] = useState<{ key: string; book: BookDetail } | null>(null)
  const [err, setErr] = useState(false)
  const [authorBooks, setAuthorBooks] = useState<ListState | null>(null)
  const [recs, setRecs] = useState<ListState | null>(null)
  const [hot, setHot] = useState<ListState | null>(null)
  const listKey = `${site.id}|${bookId || ''}`

  // 详情 + 衍生列表(其它作品 / 猜您喜欢 / 热门榜): loading/失效态由 key 比对推导;
  // 所有 setState 均在请求回调内, alive 守卫防止卸载/切换后写入
  useEffect(() => {
    if (!bookId) return
    let alive = true
    const key = `${site.id}|${bookId}`
    fetchBook(bookId, 1, 100)
      .then((d) => {
        if (!alive) return
        const b = d.book
        setErr(false)
        setDetail({ key, book: b })
        // 其它作品: 按作者名检索(q 匹配书名/作者/关键词)后精确过滤同作者, 多取一页再截 6 本
        if (b.author) {
          fetchBooks({ site: site.id, q: b.author, size: 24 })
            .then((r) => { if (alive) setAuthorBooks({ key, books: r.books.filter((o) => o.author === b.author && o.id !== bookId).slice(0, 6) }) })
            .catch(() => { if (alive) setAuthorBooks({ key, books: [] }) })
        } else {
          setAuthorBooks({ key, books: [] })
        }
        const cat = b.categoryId || undefined
        // 猜您喜欢: 同分类按字数, 多取 1 本补偿排除自身
        fetchBooks({ site: site.id, cat, sort: 'words', size: 9 })
          .then((r) => { if (alive) setRecs({ key, books: r.books.filter((o) => o.id !== bookId).slice(0, 8) }) })
          .catch(() => { if (alive) setRecs({ key, books: [] }) })
        // 热门{分类}小说下载(近 30 天口径 → 本站按字数)
        fetchBooks({ site: site.id, cat, sort: 'words', size: 12 })
          .then((r) => { if (alive) setHot({ key, books: r.books }) })
          .catch(() => { if (alive) setHot({ key, books: [] }) })
      })
      .catch(() => { if (alive) setErr(true) })
    return () => { alive = false }
  }, [bookId, site.id])

  const fresh = !!detail && detail.key === listKey && !err
  const book = fresh && detail ? detail.book : null
  const authorList = authorBooks && authorBooks.key === listKey ? authorBooks.books : null
  const recList = recs && recs.key === listKey ? recs.books : null
  const hotList = hot && hot.key === listKey ? hot.books : null

  // 视图 SEO: SPA 内切换视图后同步 TDK / canonical / JSON-LD(首载由 page.tsx SSR 产出);
  // canonical 与地址栏同口径(伪静态默认站省略 ?site=)
  const sp = siteParamFor(sites, site)
  const style = site.pseudoStatic
  const canonical = book ? viewToUrl({ view: 'book', bookId: book.id }, sp, style) : undefined
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  // SEO 预设合成变量(与 SSR 同预设同结果)
  const bookVars = book
    ? {
        ...siteVars(site),
        book: book.name,
        author: book.author,
        keywords: book.keywords,
        intro: (book.intro || `${book.author} ${book.keywords}`.trim() || book.name).replace(/\s+/g, ' ').trim().slice(0, 200),
      }
    : {}
  // JSON-LD 直接构造(useSiteSEO 以序列化串为 effect 依赖, 新对象不触发重写, 无需手动 memo)
  const bookLd: Record<string, unknown>[] = book
    ? [{
        '@context': 'https://schema.org',
        '@type': 'Book',
        name: book.name,
        author: { '@type': 'Person', name: book.author },
        description: (book.intro || book.name).slice(0, 200),
        genre: book.category,
        inLanguage: 'zh-CN',
        url: canonical ? `${origin}${canonical}` : `${origin}/`,
      }]
    : []
  useSiteSEO({
    title: book ? seoTitle(site, 'book', bookVars) : `书籍 - ${site.name}`,
    description: book ? seoDesc(site, 'book', bookVars) : undefined,
    keywords: book?.keywords || site.keywords,
    canonicalPath: canonical,
    site,
    jsonLd: bookLd,
  })

  // 加载 / 缺参 / 错误态(所有 hook 之后的提前 return)
  if (!book) {
    const msg = !bookId ? '未指定书籍。' : err ? '书籍不存在或加载失败。' : '正在打开书籍…'
    return (
      <main className="layout">
        <section>
          <div className="panel"><div className="body"><p>{msg}</p></div></div>
        </section>
        <aside></aside>
      </main>
    )
  }

  const b = book
  const cover = coverSrc(b.cover)
  const hrefOf = (p: ViewParams) => viewToUrl(p, sp, style)
  const go = (p: ViewParams) => (e: MouseEvent) => { e.preventDefault(); navigate(p) }
  const no = (e: MouseEvent) => e.preventDefault()
  const homeNav: ViewParams = { view: 'home' }
  const catNav: ViewParams = { view: 'category', cat: b.category }
  const authorNav: ViewParams = { view: 'search', q: b.author }
  const readNav: ViewParams = { view: 'read', bookId: b.id }
  const paras = introParas(b.intro)
  // 上下部翻页: 热门列表中排除自身后的相邻两本
  const others = (hotList || []).filter((o) => o.id !== b.id)
  const prevBook = others[0]
  const nextBook = others[1]

  return (
    <main className="layout">
      <section>
        <nav className="bd-crumb" aria-label="面包屑导航">
          <a href={hrefOf(homeNav)} onClick={go(homeNav)}>首页</a>
          <i>›</i>
          {b.category && (
            <>
              <a href={hrefOf(catNav)} onClick={go(catNav)}>{b.category}</a>
              <i>›</i>
            </>
          )}
          <span>{b.name}</span>
        </nav>

        {/* 书籍信息 */}
        <article className="panel">
          <h3>《{b.name}》</h3>
          <div className="body detail">
            <div className="pic">
              {cover ? <img src={cover} alt={`《${b.name}》封面`} /> : null}
              <a className="copy-btn" href="#" onClick={no}>加入收藏</a>
            </div>
            <div className="kv">
              <p><strong>书籍作者：</strong><a href={hrefOf(authorNav)} title={b.author} onClick={go(authorNav)}>{b.author}</a>{' '}</p>
              <p><strong>书籍分类：</strong>{b.category || '未分类'}</p>
              <p><strong>书籍大小：</strong>{fmtWan(b.wordCount)}</p>
              <p><strong>写作进度：</strong><span className="sfwj">{statusLabel(b.status)}</span></p>
              <p><strong>上传时间：</strong>{fmtDate(b.updatedAt) || '未知'}</p>
              <p><strong>下载方式：</strong>全本免费</p>
            </div>
            <div className="author-side">
              <h4>其它作品</h4>
              {authorList && authorList.length > 0 ? (
                authorList.map((o) => {
                  const nav: ViewParams = { view: 'book', bookId: o.id }
                  return (
                    <Fragment key={o.id}>
                      <span className="classname">{o.category || '其它'}</span>
                      <a href={hrefOf(nav)} title={o.name} onClick={go(nav)}>{o.name}</a>
                    </Fragment>
                  )
                })
              ) : authorList ? (
                <span className="classname">暂无</span>
              ) : null}
            </div>
          </div>
        </article>

        {/* 内容简介 + 书友点评 */}
        <article className="panel intro-panel" style={{ marginTop: 14 }}>
          <h3>内容简介</h3>
          <div className="body">
            <div className="desc">
              <div className="mdi"><div className="mdi-body">
                {paras.length > 0 ? (
                  paras.map((lines, i) => (
                    <p key={i}>
                      {lines.map((ln, j) => (
                        <Fragment key={j}>
                          {j > 0 && (<><br /><span className="mdi-in" aria-hidden="true"></span></>)}
                          {ln}
                        </Fragment>
                      ))}
                    </p>
                  ))
                ) : (
                  <p>暂无简介</p>
                )}
              </div></div>
            </div>
            <div id="aiReviewBox" className="ai-review-box" data-book-id={b.id}>
              <div className="ur-head"><div className="ur-head-left"><h4 className="ai-review-title">书友点评</h4></div></div>
              <div className="ai-review-list" id="aiReviewList"></div>
              <div className="user-review-empty">暂无点评，欢迎成为第一位点评的书友</div>
              <div className="ai-review-actions" id="aiReviewActions">
                <button type="button" className="ai-review-btn user-review-btn" id="userReviewOpenBtn" onClick={no}>我要点评</button>
                <button type="button" className="ai-review-btn ai-review-btn-ai" onClick={no}>让AI点评</button>
                <span id="aiReviewStatus" className="ai-review-status"></span>
              </div>
            </div>
          </div>
        </article>

        {/* 下载与说明 */}
        <article className="panel" style={{ marginTop: 14 }}>
          <h3>下载与说明</h3>
          <div className="body">
            <div className="dl-acts">
              <a className="download-btn dl-main" href={`/api/public/download?book=${encodeURIComponent(b.id)}`} target="_blank" rel="noopener">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14"></path></svg>
                <span>下载TXT电子书</span>
              </a>
              <a className="download-btn dl-read" href={hrefOf(readNav)} onClick={go(readNav)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M4 5h6a2 2 0 012 2v12a2 2 0 00-2-2H4zM20 5h-6a2 2 0 00-2 2v12a2 2 0 012-2h6z"></path></svg>
                <span>在线阅读全文</span>
              </a>
            </div>
            <div className="book-qa in-dl">
              <div className="bq-head">
                <div className="bq-title-grp"><span className="bq-title">排雷问答</span><span className="bq-count">点标签向书友提问</span></div>
                <a className="bq-ask" href="#" onClick={no}>我要提问</a>
              </div>
              <div className="bq-quick bq-quick-expose">
                {QUICK_QA.map((t) => <span key={t}>{t}</span>)}
              </div>
            </div>
          </div>
        </article>

        {/* 上传者说明 + 感谢/投喂(本站无上传者, 改为书库收录说明) */}
        <article className="panel book-thanks">
          <div className="bt-head">
            <div className="bt-who"><span>本书由本站书库收录整理</span></div>
            <button type="button" className="bt-cta" data-bt-toggle="" onClick={no}>感谢 / 投喂</button>
          </div>
        </article>

        {/* 猜您喜欢 */}
        <article className="panel lk-panel" style={{ marginTop: 14 }}>
          <h3>猜您喜欢<small>根据书友下载和题材推荐</small></h3>
          <div className="body">
            {!recList ? (
              <p>推荐载入中…</p>
            ) : recList.length === 0 ? (
              <p>暂无相关推荐</p>
            ) : (
              <div className="lk-grid">
                {recList.map((r) => {
                  const nav: ViewParams = { view: 'book', bookId: r.id }
                  const rc = coverSrc(r.cover)
                  const badge = badgeOf(r.status)
                  return (
                    <a key={r.id} className="lk-card" href={hrefOf(nav)} title={r.name} onClick={go(nav)}>
                      <div className="lk-cv">
                        {rc ? <img src={rc} alt={`${r.name}封面`} loading="lazy" /> : null}
                        {badge ? <em>{badge}</em> : null}
                      </div>
                      <div className="lk-i">
                        <div className="lk-h"><b>{r.name}</b><span className="lk-au">{r.author}</span></div>
                        <span className="lk-x">{(r.intro || '').replace(/\s+/g, ' ').trim()}</span>
                        <span className="lk-why lk-hot">同类热门</span>
                      </div>
                    </a>
                  )
                })}
              </div>
            )}
          </div>
        </article>
      </section>

      <aside>
        {/* 作者名片(源站为电子书发布者名片, 同 DOM 换真实数据) */}
        <article className="panel publisher-card" aria-labelledby="publisher-title">
          <h3 id="publisher-title">本书作者</h3>
          <div className="publisher-body">
            <div className="publisher-identity">
              <a className="publisher-avatar" href={hrefOf(authorNav)} onClick={go(authorNav)}>
                {cover ? <img src={cover} alt={`${b.author}的头像`} width="52" height="52" /> : null}
              </a>
              <div className="publisher-meta">
                <a className="publisher-name" href={hrefOf(authorNav)} onClick={go(authorNav)}>{b.author}</a>
                <span className="publisher-caption">本书由 {b.author} 创作</span>
              </div>
            </div>
            <div className="publisher-footer">
              {/* 粉丝数槽位为窄列(源站数字很小): 数值与单位拆开, 单位并入标签, 避免大数折成三行 */}
              <div className="publisher-fans">
                <strong>{fanNum(b.wordCount)}</strong><span>{fanUnit(b.wordCount)}字数</span>
              </div>
              <div className="publisher-actions">
                <a className="publisher-msg" href={hrefOf(authorNav)} onClick={go(authorNav)}>
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"></path></svg>
                  <span>看TA的书</span>
                </a>
                <button type="button" className="publisher-follow" aria-pressed="false" onClick={go(authorNav)}>
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"></path></svg>
                  <span>TA的作品</span>
                </button>
              </div>
            </div>
            <div className="publisher-status" role="status" aria-live="polite"></div>
          </div>
        </article>

        {/* 热门{分类}小说下载 */}
        <article className="panel rank">
          <h3>热门{b.category || ''}小说下载<small className="hot-sub">近 30 天</small></h3>
          <div className="body">
            {!hotList ? (
              <p>榜单载入中…</p>
            ) : hotList.length === 0 ? (
              <p>暂无榜单数据</p>
            ) : (
              <ul className="lines">
                {hotList.map((r, i) => {
                  const nav: ViewParams = { view: 'book', bookId: r.id }
                  return (
                    <li key={r.id}>
                      <span className="no">{i + 1}</span>
                      <a href={hrefOf(nav)} title={r.name} onClick={go(nav)}>{r.name}</a>
                      <span className="date">{r.author}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </article>

        {/* 上下部翻页 */}
        <article className="panel" style={{ marginTop: 14 }}>
          <h3>上下部翻页</h3>
          <div className="body">
            <ul className="lines">
              {prevBook && (
                <li><a href={hrefOf({ view: 'book', bookId: prevBook.id })} title={prevBook.name} onClick={go({ view: 'book', bookId: prevBook.id })}>{prevBook.name}</a></li>
              )}
              {nextBook && (
                <li><a href={hrefOf({ view: 'book', bookId: nextBook.id })} title={nextBook.name} onClick={go({ view: 'book', bookId: nextBook.id })}>{nextBook.name}</a></li>
              )}
              <li><a href={hrefOf(catNav)} onClick={go(catNav)}>返回列表</a></li>
            </ul>
          </div>
        </article>
      </aside>
    </main>
  )
}
