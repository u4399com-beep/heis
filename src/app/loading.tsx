// ============================================================
// 路由级加载骨架 — Next.js app-router 约定的 loading 文件
// 路由切换 / SSR 数据未就绪时显示
// ============================================================
import { Loader2 } from 'lucide-react'

export default function Loading() {
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-zinc-950 px-4 text-center text-zinc-400"
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-8 w-8 animate-spin text-violet-400" aria-hidden />
      <p className="text-sm">正在加载…</p>
      <span className="sr-only">页面正在加载, 请稍候</span>
    </div>
  )
}
