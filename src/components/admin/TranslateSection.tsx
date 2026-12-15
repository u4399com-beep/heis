'use client'

// ============================================================
// TranslateSection — 内容翻译工作台(双引擎)
// 引擎: opus(OPUS-MT 快速) / hymt(腾讯混元 HY-MT1.5-1.8B GGUF 高质量, 本地 llama.cpp)
// 能力: 服务状态与引擎切换 / 书籍翻译进度总览 / 试译前 N 章 / 全本翻译 /
//       译文预览 / 译文另存为 TXT 导出
// 译文存储: Translation 表(章节级 field=content/title, 与原文完全隔离, 不动原章)
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Languages, Inbox, Loader2, RefreshCw, Eye, FileDown, FlaskConical, BookText, CircleCheck, CircleX, CircleDashed } from 'lucide-react'
import { toast } from 'sonner'
import { api } from './helpers'
import { Skeleton } from '@/components/ui/skeleton'

interface TranslateBookRow {
  id: string
  name: string
  author: string
  chaptersTotal: number
  translated: number
  pending: number
  failed: number
}

interface ServiceStatus {
  serviceAvailable: boolean
  serviceError?: string
  engine: 'opus' | 'hymt' | null
  modelFileExists: boolean | null
}

interface PreviewData {
  chapterId: string
  idx: number | null
  srcTitle: string
  title: string
  content: string
  lang: string
}

const ENGINE_META: Record<'opus' | 'hymt', { label: string; desc: string }> = {
  opus: { label: 'OPUS-MT', desc: '快速 · CPU ~100字/s · 质量一般' },
  hymt: { label: 'HY-MT1.5-1.8B', desc: '腾讯混元 GGUF · 专名保留 · CPU 5-8字/s' },
}

export function TranslateSection() {
  const [rows, setRows] = useState<TranslateBookRow[]>([])
  const [status, setStatus] = useState<ServiceStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [starting, setStarting] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [preview, setPreview] = useState<PreviewData | null>(null)

  // 40-B: 卸载守卫
  const aliveRef = useRef(true)
  useEffect(() => () => { aliveRef.current = false }, [])

  const load = useCallback(async () => {
    try {
      const [books, st] = await Promise.all([
        api.get<TranslateBookRow[]>('/api/admin/translate/books'),
        api.get<ServiceStatus>('/api/admin/translate/status'),
      ])
      if (!aliveRef.current) return
      setRows(Array.isArray(books) ? books : [])
      setStatus(st)
    } catch (e) {
      if (!aliveRef.current) return
      toast.error(e instanceof Error ? e.message : '加载翻译数据失败')
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // 轮询: 有在途翻译(pending>0)时 4s 刷新, 其余 15s 低频刷新
  useEffect(() => {
    const busy = rows.some((r) => r.pending > 0)
    const timer = setInterval(load, busy ? 4000 : 15000)
    return () => clearInterval(timer)
  }, [rows, load])

  const startTranslate = async (row: TranslateBookRow, limit?: number) => {
    setStarting(row.id + (limit ? `-${limit}` : ''))
    try {
      const res = await api.post<{ message: string }>(`/api/admin/translate/book/${row.id}`, limit ? { limit } : {})
      toast.success(res?.message || '已加入翻译队列')
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '启动翻译失败')
    } finally {
      if (aliveRef.current) setStarting(null)
    }
  }

  const switchEngine = async (engine: 'opus' | 'hymt') => {
    if (status?.engine === engine) return
    try {
      await api.put('/api/admin/translate/engine', { engine })
      toast.success(`已切换引擎: ${ENGINE_META[engine].label}`)
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '引擎切换失败')
    }
  }

  const openPreview = async (row: TranslateBookRow) => {
    setPreviewOpen(true)
    setPreviewLoading(true)
    setPreview(null)
    try {
      const data = await api.get<PreviewData | null>(`/api/admin/translate/book/${row.id}/preview`)
      if (!aliveRef.current) return
      if (!data) toast.info('暂无已完成译文, 请先启动翻译')
      setPreview(data)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '获取预览失败')
    } finally {
      if (aliveRef.current) setPreviewLoading(false)
    }
  }

  const exportTxt = (row: TranslateBookRow) => {
    // 附件下载走原生跳转(浏览器接管 Content-Disposition)
    window.open(`/api/admin/translate/book/${row.id}/export`, '_blank')
    toast.success(`《${row.name}》译文 TXT 导出请求已发出`)
  }

  const filtered = rows.filter(
    (r) => !keyword.trim() || r.name.toLowerCase().includes(keyword.toLowerCase()) || r.author.toLowerCase().includes(keyword.toLowerCase()),
  )

  const engine = status?.engine

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
            <Languages className="h-5 w-5 text-violet-400" />
            内容翻译
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            本地引擎翻译已采章节, 译文另存(Translation 表 / TXT 导出), 不动原文
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-9 w-44 border-zinc-700 bg-zinc-950 text-sm"
            placeholder="搜索书名/作者…"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <Button variant="outline" size="sm" className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
        </div>
      </div>

      {/* 服务状态 + 引擎切换 */}
      <Card className="border-zinc-800 bg-zinc-900/60">
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex h-2 w-2 rounded-full ${status?.serviceAvailable ? 'bg-emerald-400' : 'bg-red-400'}`}
              aria-hidden
            />
            <span className="text-sm text-zinc-200">
              翻译服务{status?.serviceAvailable ? '在线' : `离线${status?.serviceError ? `(${status.serviceError})` : ''}`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-500">引擎</span>
            {(Object.keys(ENGINE_META) as Array<'opus' | 'hymt'>).map((key) => {
              const active = engine === key
              const disabled = !status?.serviceAvailable || (key === 'hymt' && status?.modelFileExists === false)
              return (
                <button
                  key={key}
                  type="button"
                  disabled={disabled}
                  onClick={() => switchEngine(key)}
                  title={ENGINE_META[key].desc}
                  aria-pressed={active}
                  className={`rounded-md border px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? 'border-violet-500/50 bg-violet-500/15 text-violet-300'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  {ENGINE_META[key].label}
                </button>
              )
            })}
          </div>
          <p className="text-xs text-zinc-500">{engine ? ENGINE_META[engine].desc : '等待服务就绪…'}</p>
        </CardContent>
      </Card>

      <Card className="border-zinc-800 bg-zinc-900/60">
        <CardContent className="p-0">
          {loading && filtered.length === 0 ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="h-4 w-40 max-w-40" />
                  <Skeleton className="h-4 flex-1 max-w-72" />
                  <Skeleton className="ml-auto h-4 w-40" />
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center">
              <Inbox className="mx-auto h-10 w-10 text-zinc-600" aria-hidden />
              <p className="mt-3 text-sm text-zinc-400">
                {rows.length === 0 ? '暂无已采集章节的书籍, 请先运行采集任务' : `没有匹配「${keyword}」的书籍`}
              </p>
            </div>
          ) : (
            <div className="admin-scroll overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-zinc-800 text-left text-xs text-zinc-500">
                    <th className="px-4 py-3 font-medium">书籍</th>
                    <th className="px-3 py-3 font-medium">章节</th>
                    <th className="px-3 py-3 font-medium">译文进度</th>
                    <th className="px-3 py-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const pct = r.chaptersTotal > 0 ? Math.round((r.translated / r.chaptersTotal) * 100) : 0
                    const busy = r.pending > 0
                    return (
                      <tr key={r.id} className="border-b border-zinc-800/70 last:border-0">
                        <td className="max-w-[240px] px-4 py-3">
                          <div className="truncate font-medium text-zinc-200" title={r.name}>{r.name}</div>
                          <div className="truncate text-xs text-zinc-500">{r.author || '佚名'}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-zinc-400">
                          {r.chaptersTotal} 章
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex w-44 items-center gap-2">
                            <Progress value={pct} className="h-2 flex-1 bg-zinc-800" aria-label={`《${r.name}》翻译进度 ${pct}%`} />
                            <span className="w-9 text-right text-xs text-zinc-400">{pct}%</span>
                          </div>
                          <div className="mt-1 flex items-center gap-3 text-[11px]">
                            <span className="inline-flex items-center gap-1 text-emerald-400/90">
                              <CircleCheck className="h-3 w-3" /> {r.translated}
                            </span>
                            <span className={`inline-flex items-center gap-1 ${busy ? 'animate-pulse text-amber-400' : 'text-zinc-500'}`}>
                              <CircleDashed className="h-3 w-3" /> {r.pending}
                            </span>
                            <span className="inline-flex items-center gap-1 text-red-400/80">
                              <CircleX className="h-3 w-3" /> {r.failed}
                            </span>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          <div className="inline-flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100"
                              disabled={!status?.serviceAvailable || !!starting || busy}
                              onClick={() => startTranslate(r, 3)}
                            >
                              {starting === `${r.id}-3` ? <Loader2 className="h-3 w-3 animate-spin" /> : <FlaskConical className="h-3 w-3" />}
                              试译3章
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100"
                              disabled={!status?.serviceAvailable || !!starting || busy}
                              onClick={() => startTranslate(r)}
                            >
                              {starting === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <BookText className="h-3 w-3" />}
                              全本翻译
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100"
                              disabled={r.translated === 0}
                              onClick={() => openPreview(r)}
                            >
                              <Eye className="h-3 w-3" />
                              预览
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100"
                              disabled={r.translated === 0}
                              onClick={() => exportTxt(r)}
                            >
                              <FileDown className="h-3 w-3" />
                              TXT
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 译文预览 */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="sm:max-w-[min(720px,96vw)] border-zinc-800 bg-zinc-900">
          <DialogHeader>
            <DialogTitle className="text-base text-zinc-100">译文预览</DialogTitle>
            <DialogDescription className="text-xs text-zinc-500">
              {preview ? `第${preview.idx ?? '?'}章 · 原文「${preview.srcTitle}」→ 译文「${preview.title}」` : '加载中…'}
            </DialogDescription>
          </DialogHeader>
          {previewLoading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />
            </div>
          ) : preview ? (
            <div className="admin-scroll max-h-[60vh] overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950 p-4">
              <div className="whitespace-pre-wrap text-sm leading-7 text-zinc-300">
                {preview.content.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p\s*>/gi, '\n\n').replace(/<[^>]+>/g, '').trim()}
              </div>
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-zinc-500">暂无译文</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
