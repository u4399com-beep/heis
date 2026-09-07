'use client'

// ============================================================
// 路由级错误边界 — 任意运行时错误捕获 (Next.js app-router 约定)
// 仅捕当前路由树抛出的运行时错误; root layout 错误由 global-error.tsx
// ============================================================
import { useEffect } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('[route-error]', error?.message || error, error?.stack)
  }, [error])

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-950 px-4 text-center text-zinc-100">
      <AlertTriangle className="h-12 w-12 text-amber-400" aria-hidden />
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">出错了</h1>
        <p className="max-w-md text-sm text-zinc-400">
          页面渲染时遇到问题。您可以尝试重试, 或返回首页继续浏览。
        </p>
        {error?.message && (
          <p className="mt-2 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-500">
            {error.message}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          className="gap-1.5"
          onClick={() => reset()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          重试
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="border-zinc-700 bg-transparent text-zinc-300 hover:bg-zinc-800"
          onClick={() => {
            window.location.href = '/'
          }}
        >
          返回首页
        </Button>
      </div>
    </div>
  )
}
