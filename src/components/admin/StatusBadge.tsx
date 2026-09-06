'use client'

// ============================================================
// StatusBadge — 统一状态徽章渲染
// 三类内置映射: task / book / download; 复用 helpers.ts 的 *_STATUS_META
// (TASK / BOOK / DOWNLOAD 三套已收口到 helpers.ts)。
// 调用方传 { kind, status }, 内部按映射查色 + 中文标签。
// spinning=true 时叠加 Loader2(用于运行中状态), 与各 Section 既有形态对齐。
// ============================================================
import { Loader2 } from 'lucide-react'
import {
  BOOK_STATUS_META,
  DOWNLOAD_STATUS_META,
  TASK_STATUS_META,
  type StatusMeta,
} from './helpers'

export type StatusBadgeKind = 'task' | 'book' | 'download'

/** kind → meta map; download 用 DOWNLOAD_STATUS_META(已收口到 helpers) */
const META_BY_KIND: Record<StatusBadgeKind, Record<string, StatusMeta>> = {
  task: TASK_STATUS_META,
  book: BOOK_STATUS_META,
  download: DOWNLOAD_STATUS_META,
}

/** 运行中态: 显示 spinner 的状态白名单 */
const SPINNING_STATUSES: Record<StatusBadgeKind, Set<string>> = {
  task: new Set(['running']),
  book: new Set(),
  download: new Set(['pending', 'running']),
}

export interface StatusBadgeProps {
  kind: StatusBadgeKind
  status: string
  /** 默认 true; 显式 false 时强制不渲染 spinner */
  spinning?: boolean
  /** compact=true 对齐 DownloadsSection 旧形态(px-2 py-0.5); 默认对齐 Tasks/BooksSection(px-2.5 py-0.5 font-medium) */
  compact?: boolean
  className?: string
}

export function StatusBadge({ kind, status, spinning = true, compact = false, className = '' }: StatusBadgeProps) {
  const fallback = META_BY_KIND[kind].pending || META_BY_KIND[kind].unknown
  const meta = META_BY_KIND[kind][status] || fallback
  const showSpin = spinning && SPINNING_STATUSES[kind].has(status)
  const sizeCls = compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-[11px] font-medium'
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border ${sizeCls} ${meta.className} ${className}`}>
      {showSpin && <Loader2 className="h-3 w-3 animate-spin" />}
      {meta.label}
    </span>
  )
}
