// ============================================================
// 九霄中文网 1:1 复刻 — 阅读页
// reader-frame(暖纸纹理) + reader-paragraph(段落) + 工具栏(字号/目录/夜间)
// 配色: reader-paper #e7d2ae, reader-ink #352a18, border #c7b18d
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ListTree, Moon, Sun, Settings } from 'lucide-react'
import { fetchChapter } from '../public/data'
import type { ChapterData } from '../public/types'
import { usePublic } from '../public/ctx'
import { formatWords } from '../public/seo'
import { Sk } from '../public/bits'
import { JX } from './tokens'
import type { ViewParams } from '../public/ctx'

function ReadSkeleton() {
  return (
    <div className="mx-auto max-w-[850px] space-y-4 p-6" style={{ background: JX.readerContainerBg, minHeight: '100vh' }}>
      <div className="h-8 w-32 animate-pulse rounded" style={{ background: JX.readerBorder }} />
      <div className="rounded-lg p-8" style={{ background: JX.readerPaper }}>
        <div className="space-y-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-4 w-full animate-pulse rounded" style={{ background: JX.readerBorder, opacity: 0.3 }} />)}</div>
      </div>
    </div>
  )
}

export function JiuxiaoRead({ chapterId }: { chapterId?: string }) {
  const { site, navigate } = usePublic()
  const [data, setData] = useState<ChapterData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [night, setNight] = useState(false)
  const [fontSize, setFontSize] = useState(22)
  const [showTools, setShowTools] = useState(false)

  useEffect(() => {
    if (!chapterId) return
    let alive = true
    fetchChapter(chapterId)
      .then((d) => { if (alive) { setData(d); setLoading(false) } })
      .catch((e: Error) => { if (alive) { setError(e.message); setLoading(false) } })
    return () => { alive = false }
  }, [chapterId])

  if (loading) return <ReadSkeleton />
  if (error || !data) return <div className="p-8 text-center" style={{ color: JX.text }}>章节加载失败</div>

  const { chapter, book, prev, next } = data
  const content = chapter.content || '<p>本章节内容为空</p>'

  // 阅读器配色 (夜间/日间)
  const paper = night ? '#1a1a1a' : JX.readerPaper
  const ink = night ? '#a0a0a0' : JX.readerInk
  const panel = night ? '#252525' : JX.readerPanel
  const border = night ? 'rgba(255,255,255,0.08)' : JX.readerBorder
  const containerBg = night ? '#121212' : JX.readerContainerBg

  return (
    <div
      className="min-h-screen"
      style={{
        background: containerBg,
        fontFamily: JX.readerFont,
      }}
    >
      <div className="mx-auto" style={{ maxWidth: JX.readerWidth }}>
        {/* reader-frame — 暖纸面板 */}
        <article
          className="relative px-6 py-8 sm:px-10 sm:py-12"
          style={{
            background: paper,
            borderLeft: `1px solid ${border}`,
            borderRight: `1px solid ${border}`,
            minHeight: '100vh',
          }}
        >
          {/* 返回 + 章节标题 */}
          <div className="mb-6 flex items-center justify-between">
            <button
              onClick={() => book && navigate({ view: 'book', bookId: book.id } as ViewParams)}
              className="flex items-center gap-1 text-sm hover:opacity-70"
              style={{ color: ink }}
            >
              <ChevronLeft className="h-4 w-4" />
              {book?.name || '返回'}
            </button>
            <button
              onClick={() => setShowTools(!showTools)}
              className="flex items-center gap-1 text-sm hover:opacity-70"
              style={{ color: ink }}
            >
              <Settings className="h-4 w-4" />
              工具
            </button>
          </div>

          {/* 章节标题 */}
          <h1
            className="mb-8 text-center"
            style={{
              fontFamily: JX.nameFont,
              fontSize: 'clamp(22px, 4vw, 28px)',
              fontWeight: 700,
              color: ink,
              textShadow: night ? 'none' : '0 1px 2px rgba(0,0,0,0.05)',
            }}
          >
            {chapter.title}
          </h1>

          {/* 正文 */}
          <div
            className="reader-content"
            style={{
              fontSize: `${fontSize}px`,
              lineHeight: 1.6,
              color: ink,
            }}
            dangerouslySetInnerHTML={{ __html: content }}
          />

          {/* 上一章/下一章导航 */}
          <div className="mt-12 flex items-center justify-between border-t pt-6" style={{ borderColor: border }}>
            <button
              onClick={() => prev && navigate({ view: 'read', chapterId: prev.id } as ViewParams)}
              disabled={!prev}
              className="flex items-center gap-1 rounded-lg px-4 py-2.5 text-sm font-medium disabled:opacity-30"
              style={{ background: panel, color: ink, border: `1px solid ${border}` }}
            >
              <ChevronLeft className="h-4 w-4" />
              上一章
            </button>
            <button
              onClick={() => book && navigate({ view: 'book', bookId: book.id } as ViewParams)}
              className="flex items-center gap-1 rounded-lg px-4 py-2.5 text-sm font-medium"
              style={{ background: panel, color: ink, border: `1px solid ${border}` }}
            >
              <ListTree className="h-4 w-4" />
              目录
            </button>
            <button
              onClick={() => next && navigate({ view: 'read', chapterId: next.id } as ViewParams)}
              disabled={!next}
              className="flex items-center gap-1 rounded-lg px-4 py-2.5 text-sm font-medium disabled:opacity-30"
              style={{ background: panel, color: ink, border: `1px solid ${border}` }}
            >
              下一章
              <ChevronLeft className="h-4 w-4 rotate-180" />
            </button>
          </div>
        </article>
      </div>

      {/* 工具栏 (弹出) */}
      {showTools && (
        <div className="fixed bottom-0 left-0 right-0 z-50 border-t" style={{ background: panel, borderColor: border }}>
          <div className="mx-auto flex max-w-[850px] items-center justify-center gap-4 p-3">
            <button onClick={() => setFontSize((s) => Math.max(16, s - 1))} className="rounded-lg px-3 py-2 text-sm" style={{ background: paper, color: ink, border: `1px solid ${border}` }}>
              A-
            </button>
            <span className="text-sm tabular-nums" style={{ color: ink }}>{fontSize}px</span>
            <button onClick={() => setFontSize((s) => Math.min(32, s + 1))} className="rounded-lg px-3 py-2 text-sm" style={{ background: paper, color: ink, border: `1px solid ${border}` }}>
              A+
            </button>
            <button onClick={() => setNight(!night)} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm" style={{ background: night ? JX.accent : paper, color: night ? '#fff' : ink, border: `1px solid ${border}` }}>
              {night ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              {night ? '日间' : '夜间'}
            </button>
            <button onClick={() => setShowTools(false)} className="rounded-lg px-3 py-2 text-sm" style={{ background: paper, color: ink, border: `1px solid ${border}` }}>
              关闭
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
