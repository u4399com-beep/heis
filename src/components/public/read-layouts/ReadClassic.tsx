// ============================================================
// 阅读布局 · classic 典书版（仿 guichuideng.info 经典书站 DNA）
// 居中窄栏纸面 + 衬线正文 + 面包屑 + 章节头尾装饰分隔
// + 上一章/目录/下一章 经典三键导航 + 懒加载目录抽屉
// ============================================================
'use client'

import { useState } from 'react'
import { AArrowDown, AArrowUp, ArrowUpToLine, ChevronLeft, ChevronRight, ListTree, Moon, Sun } from 'lucide-react'
import { readOf } from '@/lib/crawl/themes'
import { usePublic } from '../ctx'
import { formatWords, withAlpha } from '../seo'
import { Sk } from '../bits'
import { AdSlot } from '../AdSlot'
import {
  ChapterDeco,
  ChapterEndDeco,
  MidAdContent,
  TocDrawer,
  actualFontPx,
  lineHeightLabel,
  measureLabel,
  nextLineHeight,
  nextMeasure,
  textureStyle,
  useReadingProgress,
  type ReadLayoutProps,
} from './shared'

export function ReadClassic({ data, loading, fontSize, night, onFontSize, onToggleNight, lineHeight, measure, onLineHeight, onMeasure }: ReadLayoutProps) {
  const { site, theme, navigate } = usePublic()
  const v = theme.vars
  const read = readOf(theme)
  // 用户可调行高/宽度; 缺省回退主题默认 (5-C 备忘落地 Task 8-B)
  const effLh = lineHeight ?? read.lineHeight
  const effMeasure = measure ?? read.measure
  const [drawer, setDrawer] = useState(false)
  const progress = useReadingProgress(undefined, data?.chapter.id)

  const ch = data?.chapter
  const bk = data?.book

  // jiuxiaozw.com reader 配色实测:
  //   reader-paper: #e7d2ae (暖纸面), reader-ink: #352a18 (暖棕墨)
  //   reader-panel: #faf3e5 (暖白面板), border: #c7b18d (暖边框)
  //   container bg: #d9c6a6 (暖底色, frame 外层)
  const readerPaper = night ? '#1a1a1a' : '#e7d2ae'
  const readerInk = night ? '#a0a0a0' : '#352a18'
  const readerPanel = night ? '#252525' : '#faf3e5'
  const readerBorder = night ? 'rgba(255,255,255,0.08)' : '#c7b18d'
  const containerBg = night ? '#121212' : '#d9c6a6'

  const panelBg = night ? '#1a1a1a' : readerPaper
  const textColor = night ? '#c9cdd4' : readerInk
  const titleColor = night ? '#e6e9ee' : readerInk
  const metaColor = night ? '#8b929e' : '#836533'
  const lineColor = readerBorder
  const decoColor = night ? v.accent : '#836533'

  const fontPx = actualFontPx(fontSize, read)

  const navBtn = 'inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 px-4 text-sm font-medium transition-opacity hover:opacity-75 disabled:cursor-not-allowed disabled:opacity-35 sm:flex-none sm:px-5'

  return (
    <div
      className="read-layout-classic mx-auto w-full px-3 py-5 sm:px-6 sm:py-8"
      style={{
        background: containerBg,
        minHeight: '100vh',
        fontFamily: '"PingFang SC","Noto Sans CJK SC","Noto Sans SC","Microsoft YaHei",sans-serif',
      }}
    >
      {/* 阅读进度条 */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5" aria-hidden>
        <div
          style={{
            width: `${progress}%`,
            height: '100%',
            background: `linear-gradient(90deg, ${v.primary}, ${v.accent})`,
            transition: 'width 80ms linear',
          }}
        />
      </div>

      {/* 文头工具条（inline 形态）: 面包屑式返回 + 字号/夜间/目录 */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => bk && navigate({ view: 'book', bookId: bk.id })}
          className="inline-flex min-h-[44px] items-center gap-1 text-sm transition-opacity hover:opacity-70"
          style={{ color: v.primary, fontFamily: v.titleFont }}
          aria-label={`返回《${bk?.name || ''}》书籍页`}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          {bk?.name || '书籍详情'}
        </button>
        <div className="flex items-center gap-1.5" role="group" aria-label="阅读设置">
          <button
            type="button"
            onClick={() => onFontSize(-1)}
            className="inline-flex h-11 w-11 items-center justify-center transition-opacity hover:opacity-75"
            style={{ color: v.text, border: `1px solid ${lineColor}`, borderRadius: v.radius, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.6) }}
            aria-label="减小字号"
          >
            <AArrowDown className="h-4 w-4" aria-hidden />
          </button>
          <span className="w-10 text-center text-xs tabular-nums" style={{ color: metaColor }}>{fontPx}px</span>
          <button
            type="button"
            onClick={() => onFontSize(1)}
            className="inline-flex h-11 w-11 items-center justify-center transition-opacity hover:opacity-75"
            style={{ color: v.text, border: `1px solid ${lineColor}`, borderRadius: v.radius, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.6) }}
            aria-label="增大字号"
          >
            <AArrowUp className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={onToggleNight}
            className="inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium transition-opacity hover:opacity-75"
            style={{
              background: night ? v.primary : withAlpha(v.surfaceAlt, 0.6),
              color: night ? v.primaryText : v.text,
              border: `1px solid ${night ? v.primary : lineColor}`,
              borderRadius: v.radius,
            }}
            aria-label={night ? '切换日间模式' : '切换夜间模式'}
            aria-pressed={night}
          >
            {night ? <Sun className="h-3.5 w-3.5" aria-hidden /> : <Moon className="h-3.5 w-3.5" aria-hidden />}
            {night ? '日间' : '夜间'}
          </button>
          {/* 行距 cycle: 1.5 / 1.7 / 1.9 / 2.1 (Task 8-B) */}
          {onLineHeight && (
            <button
              type="button"
              onClick={() => onLineHeight(nextLineHeight(effLh))}
              className="inline-flex min-h-[44px] items-center gap-1 px-3 text-xs font-medium tabular-nums transition-opacity hover:opacity-75"
              style={{ border: `1px solid ${lineColor}`, color: v.text, borderRadius: v.radius, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.6) }}
              aria-label={`行距 ${lineHeightLabel(effLh)}, 点击切换至 ${lineHeightLabel(nextLineHeight(effLh))}`}
            >
              <span className="opacity-60">行距</span>
              {lineHeightLabel(effLh)}
            </button>
          )}
          {/* 阅读宽度 cycle: 窄 / 中 / 宽 (Task 8-B) */}
          {onMeasure && (
            <button
              type="button"
              onClick={() => onMeasure(nextMeasure(effMeasure))}
              className="inline-flex min-h-[44px] items-center gap-1 px-3 text-xs font-medium transition-opacity hover:opacity-75"
              style={{ border: `1px solid ${lineColor}`, color: v.text, borderRadius: v.radius, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.6) }}
              aria-label={`阅读宽度 ${measureLabel(effMeasure)}, 点击切换至 ${measureLabel(nextMeasure(effMeasure))}`}
            >
              <span className="opacity-60">宽度</span>
              {measureLabel(effMeasure)}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDrawer(true)}
            className="inline-flex min-h-[44px] items-center gap-1.5 px-3.5 text-xs font-medium transition-opacity hover:opacity-75"
            style={{ border: `1px solid ${lineColor}`, color: v.text, borderRadius: v.radius, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.6) }}
            aria-label="打开章节目录抽屉"
            aria-expanded={drawer}
          >
            <ListTree className="h-3.5 w-3.5" aria-hidden />
            目录
          </button>
        </div>
      </div>

      {/* 纸面正文面板 — jiuxiaozw.com reader-frame 风格 */}
      <article
        className="mx-auto px-4 py-7 sm:px-10 sm:py-10"
        style={{
          background: panelBg,
          border: `1px solid ${readerBorder}`,
          borderRadius: v.radius,
          maxWidth: `${effMeasure}px`,
          boxShadow: night ? undefined : '0 0 20px rgba(0,0,0,0.06)',
          ...textureStyle(read.texture, read.texture === 'paper' && !night),
        }}
        aria-label="章节正文"
      >
        {/* 面包屑（guichuideng DNA: 站名 › 书名 › 章节名） */}
        <nav className="mb-5 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: metaColor }} aria-label="面包屑">
          <button type="button" onClick={() => navigate({ view: 'home' })} className="min-h-[44px] transition-opacity hover:opacity-70" style={{ color: 'inherit' }}>
            {site.name}
          </button>
          <span aria-hidden>›</span>
          {bk && (
            <button type="button" onClick={() => navigate({ view: 'book', bookId: bk.id })} className="min-h-[44px] transition-opacity hover:opacity-70" style={{ color: 'inherit' }}>
              《{bk.name}》
            </button>
          )}
          <span aria-hidden>›</span>
          <span className="truncate" style={{ color: v.primary }}>{ch ? ch.title : '…'}</span>
        </nav>

        {loading || !ch || !bk ? (
          <div className="space-y-4 py-4">
            <Sk className="mx-auto h-7 w-1/2" />
            <div className="mx-auto max-w-2xl space-y-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Sk key={i} className="h-4 w-full" style={{ opacity: 1 - i * 0.08 }} />
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* 章节头：居中衬线标题 + 装饰分隔 + 出处 */}
            <header className="mb-7 text-center">
              <h1 className="text-xl font-black leading-snug sm:text-2xl" style={{ color: titleColor, fontFamily: v.titleFont }}>
                {ch.title}
              </h1>
              <ChapterDeco kind={read.chapterDeco} color={decoColor} />
              <p className="mt-2.5 text-xs" style={{ color: metaColor }}>
                {bk.name} · {bk.author} · {formatWords(ch.wordCount)}
              </p>
            </header>

            {/* 广告位: 章节标题下方(正文开始前注意力集中) */}
            <AdSlot slot="read_top" className="mb-4" />

            {/* 顶部章节导航(与底部三键镜像, 便于读者换章无需滚到底) */}
            <nav
              className="mb-6 flex flex-wrap items-center justify-center gap-2 border-b border-dashed pb-4 sm:gap-3"
              style={{ borderColor: lineColor }}
              aria-label="章节导航（顶部）"
            >
              <button
                type="button"
                disabled={!data?.prev}
                onClick={() => data?.prev && navigate({ view: 'read', chapterId: data.prev.id })}
                className={navBtn}
                style={{ border: `1px solid ${lineColor}`, borderRadius: v.radius, color: data?.prev ? v.primary : metaColor, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.55) }}
                aria-label="上一章"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
                上一章
              </button>
              <button
                type="button"
                onClick={() => setDrawer(true)}
                className={navBtn}
                style={{ border: `1px solid ${v.primary}`, borderRadius: v.radius, color: v.primary, background: withAlpha(v.primary, theme.dark ? 0.16 : 0.08) }}
                aria-label="打开目录"
              >
                <ListTree className="h-4 w-4" aria-hidden />
                目录
              </button>
              <button
                type="button"
                disabled={!data?.next}
                onClick={() => data?.next && navigate({ view: 'read', chapterId: data.next.id })}
                className={navBtn}
                style={{ border: `1px solid ${lineColor}`, borderRadius: v.radius, color: data?.next ? v.primary : metaColor, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.55) }}
                aria-label="下一章"
              >
                下一章
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </nav>

            {/* 正文：主题化行宽/行高/缩进/对齐, 内容来自后端清洗白名单; 行高/宽度用户可调 (Task 8-B)
                正文中部插入 read_mid 广告位(段落边界二分, 样式两半共用) */}
            <div
              className="text-justify"
              style={{
                color: textColor,
                fontFamily: v.fontFamily,
                fontSize: fontPx,
                lineHeight: effLh,
                maxWidth: effMeasure,
                margin: '0 auto',
              }}
            >
              <MidAdContent
                html={ch.content}
                innerClassName={read.indent ? '[&_p]:my-3 [&_p]:indent-8' : '[&_p]:my-4'}
                innerStyle={read.justify ? { textAlign: 'justify' } : undefined}
              />
            </div>

            <ChapterEndDeco kind={read.chapterDeco} color={decoColor} />

            {/* 广告位: 正文末尾(读完 60-80% 自然停顿位, 无广告零占位) */}
            <AdSlot slot="read_bottom" className="mt-4" />

            {/* 经典三键导航（guichuideng DNA: 虚线上下缘 + 文字键组） */}
            <nav
              className="mt-8 flex flex-wrap items-center justify-center gap-2 border-t border-dashed pt-5 sm:gap-3"
              style={{ borderColor: lineColor }}
              aria-label="章节导航"
            >
              <button
                type="button"
                disabled={!data?.prev}
                onClick={() => data?.prev && navigate({ view: 'read', chapterId: data.prev.id })}
                className={navBtn}
                style={{ border: `1px solid ${lineColor}`, borderRadius: v.radius, color: data?.prev ? v.primary : metaColor, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.55) }}
                aria-label="上一章"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
                上一章
              </button>
              <button
                type="button"
                onClick={() => setDrawer(true)}
                className={navBtn}
                style={{ border: `1px solid ${v.primary}`, borderRadius: v.radius, color: v.primary, background: withAlpha(v.primary, theme.dark ? 0.16 : 0.08) }}
                aria-label="打开目录"
              >
                <ListTree className="h-4 w-4" aria-hidden />
                目录
              </button>
              <button
                type="button"
                disabled={!data?.next}
                onClick={() => data?.next && navigate({ view: 'read', chapterId: data.next.id })}
                className={navBtn}
                style={{ border: `1px solid ${lineColor}`, borderRadius: v.radius, color: data?.next ? v.primary : metaColor, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.55) }}
                aria-label="下一章"
              >
                下一章
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="inline-flex min-h-[44px] items-center gap-1 px-3 text-xs transition-opacity hover:opacity-70"
                style={{ color: metaColor, border: `1px solid ${lineColor}`, borderRadius: v.radius, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.55) }}
                aria-label="回到顶部"
              >
                <ArrowUpToLine className="h-3.5 w-3.5" aria-hidden />
                回顶部
              </button>
            </nav>

            {/* 键盘快捷键提示（典书版底部, 不打扰阅读） */}
            <p className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[11px]" style={{ color: metaColor }}>
              <span>键盘快捷键</span>
              <kbd
                className="inline-flex h-5 min-w-5 items-center justify-center rounded px-1 font-mono text-[10px] leading-none"
                style={{ border: `1px solid ${lineColor}`, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.55), color: v.text }}
                aria-hidden
              >
                ←
              </kbd>
              <span>上一章</span>
              <span aria-hidden>·</span>
              <kbd
                className="inline-flex h-5 min-w-5 items-center justify-center rounded px-1 font-mono text-[10px] leading-none"
                style={{ border: `1px solid ${lineColor}`, background: withAlpha(v.surfaceAlt, night ? 0.15 : 0.55), color: v.text }}
                aria-hidden
              >
                →
              </kbd>
              <span>下一章</span>
            </p>
          </>
        )}
      </article>

      <TocDrawer open={drawer} onClose={() => setDrawer(false)} bookId={bk?.id} activeChapterId={ch?.id} variant="classic" />
    </div>
  )
}
