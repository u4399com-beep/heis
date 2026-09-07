'use client'

// ============================================================
// 管理端表单字段通用外壳 — Label + children(Input/Textarea/Select/Switch…) + 可选 error
// 抽取自 BooksSection/SitesSection/LinksSection/CategoriesSection 内重复 25+ 次的
// `<div className="space-y-1.5"><Label htmlFor="x" className="text-xs text-zinc-400">…</Label>{field}</div>` 样板
// 调用方仍需在 children 内自行设置 id / htmlFor 与之一致(仅 Label 用 htmlFor 关联, 不强制双向绑定)。
// ============================================================

import * as React from 'react'
import { Label } from '@/components/ui/label'

export interface AdminFieldProps {
  /** Label 文本 / 节点; 传 null/undefined 时不渲染 Label(用于纯控件行) */
  label?: React.ReactNode
  /** 关联控件 id, 非空时同时设 Label.htmlFor */
  htmlFor?: string
  /** 字段错误信息(可选, 非空时在 children 下方红色文本展示) */
  error?: React.ReactNode
  /** 字段提示文案(可选, 非空时在 children 下方 muted 文本展示, 与 error 互斥展示优先 error) */
  hint?: React.ReactNode
  /** 包装 div 的 className; 调用方用于追加 `sm:col-span-2` 等网格跨度 */
  className?: string
  /** 字段控件(Input/Textarea/Select/Switch 等) */
  children: React.ReactNode
}

/**
 * 管理端表单字段标准外壳。布局: `space-y-1.5` 的纵向 Label + 控件 + (error|hint);
 * Label 统一 zinc-400 12px; error 用 text-red-400 11px; hint 用 text-zinc-500 11px。
 *
 * 与原内联写法零差异: 仅搬运 DOM 结构与样式类到单一组件, 现有调用点替换后视觉与行为不变。
 */
export function AdminField({ label, htmlFor, error, hint, className, children }: AdminFieldProps) {
  return (
    <div className={className ? `space-y-1.5 ${className}` : 'space-y-1.5'}>
      {label !== undefined && label !== null ? (
        <Label htmlFor={htmlFor} className="text-xs text-zinc-400">
          {label}
        </Label>
      ) : null}
      {children}
      {error ? (
        <p className="text-[11px] leading-snug text-red-400">{error}</p>
      ) : hint ? (
        <p className="text-[11px] leading-snug text-zinc-500">{hint}</p>
      ) : null}
    </div>
  )
}
