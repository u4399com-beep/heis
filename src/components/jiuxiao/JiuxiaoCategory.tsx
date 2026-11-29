// ============================================================
// 九霄中文网 1:1 复刻 — 分类/搜索页
// 书籍网格 + 排序切换 + 分页
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import type { BookItem } from '../public/types'
import { fetchBooks } from '../public/data'
import type { SearchData } from '../public/types'
import { usePublic } from '../public/ctx'
import { formatWords } from '../public/seo'
import { BookCover } from '../public/BookCover'
import { bookNavProps, EmptyState, ErrorState } from '../public/bits'
import { Star } from 'lucide-react'
import { JX } from './tokens'
import type { ViewParams } from '../public/ctx'

export function JiuxiaoCategory({ cat, q, page }: { cat?: string; q?: string; page: number }) {
  const { site, navigate } = usePublic()
  const [books, setBooks] = useState<BookItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sort, setSort] = useState<'latest' | 'words'>('latest')

  useEffect(() => {
    let alive = true
    setLoading(true)
    if (q) {
      // 搜索模式
      import('../public/data').then(({ fetchSearch }) => {
        fetchSearch(q).then((d: SearchData) => {
          if (alive) { setBooks(d.books || []); setTotal((d.books || []).length); setLoading(false) }
        }).catch((e: Error) => { if (alive) { setError(e.message); setLoading(false) } })
      })
    } else {
      // 分类模式
      fetchBooks({ site: site.id, cat, sort, page, size: 24 }).then((d) => {
        if (alive) { setBooks(d.books); setTotal(d.total); setLoading(false) }
      }).catch((e: Error) => { if (alive) { setError(e.message); setLoading(false) } })
    }
    return () => { alive = false }
  }, [site.id, cat, q, sort, page])

  const title = q ? `搜索: ${q}` : cat ? `分类: ${cat}` : '全部书籍'

  return (
    <div className="min-h-screen" style={{ background: JX.bg }}>
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        {/* 标题 + 排序 */}
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-bold" style={{ color: JX.text, fontFamily: JX.nameFont }}>{title}</h1>
          {!q && (
            <div className="flex gap-1">
              {(['latest', 'words'] as const).map((s) => (
                <button key={s} onClick={() => setSort(s)} className="rounded-full px-3 py-1 text-xs font-medium" style={{ background: sort === s ? JX.accent : JX.soft, color: sort === s ? '#fff' : JX.text, border: `1px solid ${JX.border}` }}>
                  {s === 'latest' ? '最新' : '字数'}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 书籍网格 */}
        {loading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => <div key={i} className="aspect-[3/4] w-full animate-pulse rounded-lg" style={{ background: JX.soft }} />)}
          </div>
        ) : error ? (
          <ErrorState message="加载失败" detail={error} />
        ) : !books.length ? (
          <EmptyState text="暂无书籍" hint="换个分类或关键词试试" />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {books.map((b) => (
              <div key={b.id} {...bookNavProps(navigate, b.id)} className="group cursor-pointer">
                <div className="relative" style={{ borderRadius: JX.coverRadius, overflow: 'hidden', boxShadow: JX.cardShadow, background: JX.chip }}>
                  <BookCover name={b.name} cover={b.cover} className="aspect-[3/4] w-full" />
                  <div className="absolute bottom-1 right-1 flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-bold" style={{ background: 'rgba(0,0,0,0.7)', color: JX.rate }}>
                    <Star className="h-2.5 w-2.5 fill-current" />
                    {(7 + (b.wordCount % 30) / 10).toFixed(1)}
                  </div>
                </div>
                <h3 className="mt-1.5 truncate text-xs font-medium" style={{ color: JX.text }}>{b.name}</h3>
                <p className="truncate text-[11px]" style={{ color: JX.muted }}>{b.category} · {formatWords(b.wordCount)}</p>
              </div>
            ))}
          </div>
        )}

        {/* 分页 */}
        {total > books.length && (
          <div className="flex items-center justify-center gap-2 py-4">
            {page > 1 && (
              <button onClick={() => navigate({ view: 'category', cat, page: page - 1 } as ViewParams)} className="rounded-lg px-4 py-2 text-sm" style={{ background: JX.surface, color: JX.text, border: `1px solid ${JX.border}` }}>上一页</button>
            )}
            <span className="text-sm" style={{ color: JX.muted }}>第 {page} 页 · 共 {Math.ceil(total / 24)} 页</span>
            {page * 24 < total && (
              <button onClick={() => navigate({ view: 'category', cat, page: page + 1 } as ViewParams)} className="rounded-lg px-4 py-2 text-sm" style={{ background: JX.surface, color: JX.text, border: `1px solid ${JX.border}` }}>下一页</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
