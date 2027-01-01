'use client'

// ============================================================
// 后台登录面板 — page.tsx 服务端门禁(authedFromCookies)未通过时渲染
// 提交流程: POST /api/admin/auth → Set-Cookie(HttpOnly) → 整页刷新回 `/`
// (刷新后服务端重新校验 cookie, 通过则渲染 AdminApp)
// 首次使用: 系统以默认口令 admin123456 初始化, 登录页明示并在登录后横幅提示修改。
// ============================================================
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { BookOpenText, Loader2, Lock } from 'lucide-react'

export default function LoginPanel({ isDefault }: { isDefault: boolean }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!password || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const json = (await res.json()) as { ok?: boolean; message?: string }
      if (!res.ok || !json.ok) {
        setError(json.message || '登录失败, 请重试')
        return
      }
      window.location.replace('/')
    } catch {
      setError('网络异常, 请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 text-zinc-100">
      <Card className="w-full max-w-sm border-zinc-800 bg-zinc-900/80 shadow-xl">
        <CardHeader className="pb-2">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/15">
            <BookOpenText className="h-5 w-5 text-violet-400" />
          </div>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Lock className="h-4 w-4 text-violet-400" />
            后台访问口令
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-zinc-400">
            小说管理系统已开启访问鉴权, 输入口令进入后台控制中心。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isDefault && (
            <div className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-300">
              当前为初始口令 <span className="font-mono font-semibold">admin123456</span>, 登录后请前往
              「系统设置」修改, 避免陌生人进入后台。
            </div>
          )}
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="admin-password" className="text-xs text-zinc-400">
                访问口令
              </Label>
              <Input
                id="admin-password"
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder="输入口令"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-10 border-zinc-700 bg-zinc-950 text-sm text-zinc-100 placeholder:text-zinc-600"
              />
            </div>
            {error && (
              <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {error}
              </div>
            )}
            <Button type="submit" disabled={busy || !password} className="h-10 w-full bg-violet-600 text-sm hover:bg-violet-500">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              进入后台
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
