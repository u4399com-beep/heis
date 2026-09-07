// ============================================================
// 主题强调色自定义 — 前台用户可选 8 个预设主色覆盖站点主题
// - 浮动按钮 (fixed bottom-4 right-4 z-50) + Popover 色板
// - 颜色持久化到 localStorage `heis:theme-accent` (hex 字符串如 "#f59e0b")
// - 通过 onPick 回调上抛给 PublicSite 由其覆盖 theme.vars.primary,
//   同时本组件注入 <style> 标签 :root { --accent-primary: <color> }
//   供未来基于 CSS var 的组件消费 (当前前台组件多用 inline style, 故实际
//   视觉效果来自 PublicSite 的 theme.vars.primary 覆盖)
// - 不暴露 blue/indigo 色系 (项目配色规范)
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { Palette, Check } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { usePublic } from './ctx'
import { withAlpha } from './seo'

/** 8 个预设强调色 (无 blue/indigo, 符合项目配色规范) */
export const ACCENT_PRESETS: { id: string; name: string; hex: string }[] = [
  { id: 'amber', name: '琥珀', hex: '#f59e0b' },
  { id: 'orange', name: '橙', hex: '#f97316' },
  { id: 'red', name: '红', hex: '#ef4444' },
  { id: 'teal', name: '青绿', hex: '#14b8a6' },
  { id: 'green', name: '绿', hex: '#22c55e' },
  { id: 'cyan', name: '青', hex: '#06b6d4' },
  { id: 'purple', name: '紫', hex: '#a855f7' },
  { id: 'pink', name: '粉', hex: '#ec4899' },
]

export const ACCENT_STORAGE_KEY = 'heis:theme-accent'
export const ACCENT_STYLE_ID = 'heis-theme-accent-override'

/** 校验 hex 色 (#rrggbb); 合法返回原值, 否则 null */
export function isValidHex(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
}

/**
 * 注入/更新 <style id="heis-theme-accent-override"> 到 <head>:
 *   :root { --accent-primary: <color> }
 * 此 CSS var 当前无消费者 (前台组件多用 inline style 引 v.primary), 实际视觉
 * 改变由 PublicSite 通过覆盖 theme.vars.primary 实现; 此 style 标签为未来基于
 * CSS var 的组件留挂钩, 同时提供持久化语义可见性 (DOM 中可查)
 */
export function applyAccentStyle(color: string | null): void {
  if (typeof document === 'undefined') return
  const id = ACCENT_STYLE_ID
  let el = document.getElementById(id) as HTMLStyleElement | null
  if (!color) {
    if (el) el.remove()
    return
  }
  if (!el) {
    el = document.createElement('style')
    el.id = id
    document.head.appendChild(el)
  }
  el.textContent = `:root{--accent-primary:${color};}`
}

interface ThemeAccentPickerProps {
  /** 当前生效的强调色 (来自 PublicSite state, 可能为 null) */
  accent: string | null
  /** 选择新颜色时回调 (PublicSite 同步覆盖 theme.vars.primary + 持久化 localStorage) */
  onPick: (color: string | null) => void
}

export function ThemeAccentPicker({ accent, onPick }: ThemeAccentPickerProps) {
  const { theme } = usePublic()
  const v = theme.vars
  const [open, setOpen] = useState(false)

  // 挂载: 同步注入 style 标签 (与 PublicSite 的 theme.vars 覆盖互补)
  useEffect(() => {
    applyAccentStyle(accent)
  }, [accent])

  const triggerBg = accent || v.primary
  const triggerColor = theme.dark ? '#ffffff' : v.primaryText

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={accent ? `主题强调色: ${accent}, 点击修改` : '选择主题强调色'}
          aria-haspopup="dialog"
          className="fixed bottom-4 right-4 z-50 inline-flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{
            background: triggerBg,
            color: triggerColor,
            boxShadow: `0 8px 24px ${withAlpha(triggerBg, 0.45)}`,
            border: `1px solid ${theme.dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.06)'}`,
          }}
        >
          <Palette className="h-5 w-5" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[min(72vw,260px)] border bg-zinc-900/95 p-3 text-zinc-100 backdrop-blur"
        style={{ borderColor: 'rgba(255,255,255,0.12)' }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-200">主题强调色</span>
          {accent && (
            <button
              type="button"
              onClick={() => onPick(null)}
              className="text-[10px] text-zinc-400 transition-opacity hover:opacity-70"
              aria-label="恢复主题默认主色"
            >
              重置
            </button>
          )}
        </div>
        <div className="grid grid-cols-4 gap-2" role="listbox" aria-label="预设颜色">
          {ACCENT_PRESETS.map((p) => {
            const selected = accent?.toLowerCase() === p.hex.toLowerCase()
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={`${p.name} ${p.hex}`}
                onClick={() => {
                  onPick(p.hex)
                  setOpen(false)
                }}
                className="relative flex h-11 w-full items-center justify-center rounded-md transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1"
                style={{ background: p.hex }}
              >
                {selected && (
                  <Check className="h-5 w-5 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]" aria-hidden />
                )}
              </button>
            )
          })}
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
          选择后会覆盖当前站点主题的主色; 数据存于浏览器本地, 切换站点/设备不共享.
        </p>
      </PopoverContent>
    </Popover>
  )
}
