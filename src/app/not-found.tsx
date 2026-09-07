// ============================================================
// 404 页 — Next.js app-router 约定的 not-found 文件 (server component)
// ============================================================
import Link from 'next/link'
import { Compass } from 'lucide-react'

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-950 px-4 text-center text-zinc-100">
      <Compass className="h-12 w-12 text-violet-400" aria-hidden />
      <div className="space-y-1">
        <h1 className="text-3xl font-bold">404</h1>
        <p className="text-base text-zinc-300">页面不存在</p>
        <p className="max-w-md text-sm text-zinc-500">
          您访问的页面或资源不存在, 可能已被移除或链接错误。
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Link
          href="/"
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-zinc-100 px-4 text-sm font-medium text-zinc-900 transition-opacity hover:opacity-90"
        >
          返回首页
        </Link>
        <Link
          href="/?admin=1"
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-700 bg-transparent px-4 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-800"
        >
          进入后台
        </Link>
      </div>
    </div>
  )
}
