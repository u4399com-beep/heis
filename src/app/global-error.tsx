'use client'

// ============================================================
// 根级错误边界 — 当 root layout 自身抛错时启用 (替代 root layout)
// 必须自带 <html><body>, 因为此文件渲染时 root layout 已不再生效
// ============================================================
import { useEffect } from 'react'
import { AlertOctagon, RefreshCw } from 'lucide-react'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('[global-error]', error?.message || error, error?.stack)
  }, [error])

  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
          <AlertOctagon className="h-12 w-12 text-red-400" aria-hidden />
          <div className="space-y-1">
            <h1 className="text-2xl font-bold">系统错误</h1>
            <p className="max-w-md text-sm text-zinc-400">
              应用程序遇到严重错误, 无法继续渲染。请尝试刷新页面, 若问题持续请联系管理员。
            </p>
            {error?.message && (
              <p className="mt-2 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-500">
                {error.message}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-1.5 rounded-md bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900 transition-opacity hover:opacity-90"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        </div>
      </body>
    </html>
  )
}
