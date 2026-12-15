'use client'

// ============================================================
// TranslateSection — 内容翻译工作台(三引擎 + 对比实验台)
// 引擎: opus(OPUS-MT 快速) / hymt(腾讯混元 HY-MT1.5-1.8B GGUF 高质量, 本地 llama.cpp)
//      / libre(LibreTranslate 本地自托管, Argos-MT)
// 能力: 服务状态与引擎切换 / 引擎对比(同章同文横评: 并排译文+耗时+字速) /
//       书籍翻译进度总览 / 试译前 N 章 / 全本翻译 / 译文预览 / 译文另存为 TXT 导出
// 译文存储: Translation 表(章节级 field=content/title, 按 引擎+语种 各存一行, 不动原文)
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Languages,
  Inbox,
  Loader2,
  RefreshCw,
  Eye,
  FileDown,
  FlaskConical,
  BookText,
  CircleCheck,
  CircleX,
  CircleDashed,
  GitCompareArrows,
  Play,
  Clock,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from './helpers'
import { Skeleton } from '@/components/ui/skeleton'

type EngineKey = 'opus' | 'hymt' | 'libre'

interface TranslateBookRow {
  id: string
  name: string
  author: string
  chaptersTotal: number
  translated: number
  pending: number
  failed: number
}

interface LibreStatus {
  installed: boolean
  running: boolean
  ready: boolean
  booting: boolean
  error?: string
}

interface ServiceStatus {
  serviceAvailable: boolean
  serviceError?: string
  engine: EngineKey | null
  hymtLoaded: boolean | null
  libre: LibreStatus | null
}

interface PreviewData {
  chapterId: string
  idx: number | null
  srcTitle: string
  title: string
  content: string
  lang: string
  engine?: string
  engineLabel?: string
}

// ---------- 翻译时段设置 ----------
interface ScheduleState {
  enabled: boolean
  start: string
  end: string
}
const SCHEDULE_DEFAULT: ScheduleState = { enabled: false, start: '01:00', end: '07:00' }

// ---------- 引擎对比 ----------
interface CompareChapterRow {
  id: string
  idx: number
  title: string
  contentLength: number
}

interface CompareEngineResult {
  engine: EngineKey
  status: 'pending' | 'running' | 'completed' | 'failed'
  title: string
  content: string
  ms: number
  chars: number
  charRate: number
  cached: boolean
  error: string
}

interface CompareJobView {
  chapterId: string
  bookId: string
  bookName: string
  chapterIdx: number
  chapterTitle: string
  srcContent: string
  srcChars: number
  engines: EngineKey[]
  results: CompareEngineResult[]
  status: 'running' | 'completed'
  startedAt: string
  finishedAt?: string
  error?: string
}

const ENGINE_META: Record<EngineKey, { label: string; desc: string; color: string }> = {
  opus: { label: 'OPUS-MT', desc: '快速 · CPU ~100字/s · 质量一般', color: 'text-sky-300' },
  libre: { label: 'LibreTranslate', desc: '本地自托管 · Argos-MT · 质量与 opus 同档 · 可离线', color: 'text-emerald-300' },
  hymt: { label: 'HY-MT1.5-1.8B', desc: '腾讯混元 GGUF · 专名保留 · CPU 5-8字/s · 质量最佳', color: 'text-violet-300' },
}
const ENGINE_ORDER: EngineKey[] = ['opus', 'libre', 'hymt']

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[\s>]/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

function fmtSec(ms: number): string {
  if (!ms) return '-'
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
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

  // 翻译时段(Setting: translateSchedule; 限制开启时仅时段内允许翻译, 支持跨午夜)
  const [schedule, setSchedule] = useState<ScheduleState>(SCHEDULE_DEFAULT)
  const [scheduleSaving, setScheduleSaving] = useState(false)
  useEffect(() => {
    api.get<Record<string, ScheduleState>>('/api/admin/settings')
      .then((all) => {
        const s = all?.translateSchedule
        if (s && typeof s === 'object') {
          setSchedule({
            enabled: s.enabled === true,
            start: /^([01]\d|2[0-3]):[0-5]\d$/.test(s.start) ? s.start : SCHEDULE_DEFAULT.start,
            end: /^([01]\d|2[0-3]):[0-5]\d$/.test(s.end) ? s.end : SCHEDULE_DEFAULT.end,
          })
        }
      })
      .catch(() => { /* 读不到设置保持默认 */ })
  }, [])

  const saveSchedule = async (next: ScheduleState) => {
    setSchedule(next)
    setScheduleSaving(true)
    try {
      await api.put('/api/admin/settings', { translateSchedule: next })
      toast.success(next.enabled ? `翻译时段已限制: ${next.start}~${next.end}` : '翻译时段限制已关闭(全天候)')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存时段失败')
    } finally {
      if (aliveRef.current) setScheduleSaving(false)
    }
  }

  // ---------- 引擎对比状态 ----------
  const [cmpBookId, setCmpBookId] = useState('')
  const [cmpChapters, setCmpChapters] = useState<CompareChapterRow[]>([])
  const [cmpChaptersLoading, setCmpChaptersLoading] = useState(false)
  const [cmpChapterId, setCmpChapterId] = useState('')
  const [cmpEngines, setCmpEngines] = useState<Set<EngineKey>>(new Set(ENGINE_ORDER))
  const [cmpForce, setCmpForce] = useState(false)
  const [cmpStarting, setCmpStarting] = useState(false)
  const [cmpJob, setCmpJob] = useState<CompareJobView | null>(null)
  const [cmpSrc, setCmpSrc] = useState<{ title: string; content: string; srcChars: number } | null>(null)

  // 40-B: 卸载守卫
  const aliveRef = useRef(true)
  useEffect(() => () => { aliveRef.current = false }, [])

  const loadStatus = useCallback(async (): Promise<ServiceStatus | null> => {
    try {
      const st = await api.get<ServiceStatus>('/api/admin/translate/status')
      if (aliveRef.current) setStatus(st)
      return st
    } catch {
      return null
    }
  }, [])

  const loadBooks = useCallback(async (engine?: string | null) => {
    try {
      const books = await api.get<TranslateBookRow[]>('/api/admin/translate/books', engine ? { engine } : undefined)
      if (!aliveRef.current) return
      setRows(Array.isArray(books) ? books : [])
    } catch (e) {
      if (aliveRef.current) toast.error(e instanceof Error ? e.message : '加载翻译数据失败')
    }
  }, [])

  const load = useCallback(async () => {
    const st = await loadStatus()
    if (!aliveRef.current) return
    await loadBooks(st?.engine)
    if (aliveRef.current) setLoading(false)
  }, [loadStatus, loadBooks])

  useEffect(() => {
    load()
  }, [load])

  // 轮询: 有在途翻译(pending>0)或对比任务运行中时 4s 刷新, 其余 15s 低频刷新
  useEffect(() => {
    const busy = rows.some((r) => r.pending > 0) || cmpJob?.status === 'running'
    const timer = setInterval(load, busy ? 4000 : 15000)
    return () => clearInterval(timer)
  }, [rows, cmpJob, load])

  // 对比任务轮询(运行中 3s)
  useEffect(() => {
    if (cmpJob?.status !== 'running' || !cmpChapterId) return
    const timer = setInterval(async () => {
      try {
        const data = await api.get<{ chapter: { title: string; srcContent: string; srcChars: number }; job: CompareJobView | null }>(
          '/api/admin/translate/compare',
          { chapterId: cmpChapterId },
        )
        if (!aliveRef.current) return
        setCmpJob(data.job)
        if (data.chapter) setCmpSrc({ title: data.chapter.title, content: data.chapter.srcContent, srcChars: data.chapter.srcChars })
        if (data.job?.status === 'completed') {
          const failed = data.job.results.filter((r) => r.status === 'failed').length
          if (failed > 0) toast.warning(`对比完成: ${data.job.results.length - failed} 个引擎成功, ${failed} 个失败`)
          else toast.success('引擎对比完成')
          loadBooks(status?.engine)
        }
      } catch {
        // 轮询失败静默(下一轮重试)
      }
    }, 3000)
    return () => clearInterval(timer)
  }, [cmpJob, cmpChapterId, loadBooks, status?.engine])

  const startTranslate = async (row: TranslateBookRow, limit?: number) => {
    setStarting(row.id + (limit ? `-${limit}` : ''))
    try {
      const res = await api.post<{ message: string }>(`/api/admin/translate/book/${row.id}`, {
        ...(limit ? { limit } : {}),
        ...(status?.engine ? { engine: status.engine } : {}),
      })
      toast.success(res?.message || '已加入翻译队列')
      loadBooks(status?.engine)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '启动翻译失败')
    } finally {
      if (aliveRef.current) setStarting(null)
    }
  }

  const switchEngine = async (engine: EngineKey) => {
    if (status?.engine === engine) return
    try {
      const res = await api.put<{ libreBooting?: boolean }>('/api/admin/translate/engine', { engine })
      toast.success(
        res?.libreBooting
          ? '已切换引擎: LibreTranslate(后台拉起进程, 首次需加载模型, 稍候就绪)'
          : `已切换引擎: ${ENGINE_META[engine].label}`,
      )
      await loadStatus()
      loadBooks(engine)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '引擎切换失败')
    }
  }

  const openPreview = async (row: TranslateBookRow) => {
    setPreviewOpen(true)
    setPreviewLoading(true)
    setPreview(null)
    try {
      const params: Record<string, string> = {}
      if (status?.engine) params.engine = status.engine
      const data = await api.get<PreviewData | null>(`/api/admin/translate/book/${row.id}/preview`, params)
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
    const engineQs = status?.engine ? `?engine=${encodeURIComponent(status.engine)}` : ''
    window.open(`/api/admin/translate/book/${row.id}/export${engineQs}`, '_blank')
    toast.success(`《${row.name}》译文 TXT 导出请求已发出`)
  }

  // ---------- 引擎对比动作 ----------
  const pickCmpBook = async (bookId: string) => {
    setCmpBookId(bookId)
    setCmpChapters([])
    setCmpChapterId('')
    setCmpJob(null)
    setCmpSrc(null)
    if (!bookId) return
    setCmpChaptersLoading(true)
    try {
      const data = await api.get<{ chapters: CompareChapterRow[] }>('/api/admin/translate/compare', { bookId })
      if (!aliveRef.current) return
      const list = data?.chapters || []
      setCmpChapters(list)
      // 默认选最短正文章节(对比实验更快出结果), 并拉取其任务状态/已存译文
      if (list.length > 0) {
        const shortest = [...list].sort((a, b) => a.contentLength - b.contentLength)[0]
        setCmpChapterId(shortest.id)
        void viewChapterCompare(shortest.id)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '获取章节列表失败')
    } finally {
      if (aliveRef.current) setCmpChaptersLoading(false)
    }
  }

  const toggleCmpEngine = (engine: EngineKey) => {
    setCmpEngines((prev) => {
      const next = new Set(prev)
      if (next.has(engine)) next.delete(engine)
      else next.add(engine)
      return next
    })
  }

  const runCompare = async () => {
    if (!cmpChapterId || cmpEngines.size === 0) return
    setCmpStarting(true)
    setCmpJob(null)
    try {
      const res = await api.post<{ started: boolean; job: CompareJobView }>('/api/admin/translate/compare', {
        chapterId: cmpChapterId,
        engines: ENGINE_ORDER.filter((e) => cmpEngines.has(e)),
        force: cmpForce,
      })
      if (!aliveRef.current) return
      setCmpJob(res.job)
      if (cmpForce) toast.info('已启动对比(忽略缓存, 全部重译)')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '启动对比失败')
    } finally {
      if (aliveRef.current) setCmpStarting(false)
    }
  }

  const viewChapterCompare = async (chapterId: string) => {
    setCmpChapterId(chapterId)
    setCmpJob(null)
    try {
      const data = await api.get<{ chapter: { title: string; srcContent: string; srcChars: number }; job: CompareJobView | null }>(
        '/api/admin/translate/compare',
        { chapterId },
      )
      if (!aliveRef.current) return
      if (data.chapter) setCmpSrc({ title: data.chapter.title, content: data.chapter.srcContent, srcChars: data.chapter.srcChars })
      setCmpJob(data.job?.chapterId === chapterId ? data.job : null)
    } catch {
      // 静默
    }
  }

  const filtered = rows.filter(
    (r) => !keyword.trim() || r.name.toLowerCase().includes(keyword.toLowerCase()) || r.author.toLowerCase().includes(keyword.toLowerCase()),
  )

  const engine = status?.engine
  const libreInstalled = status?.libre?.installed ?? false
  const libreBooting = status?.libre?.booting === true

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
            <Languages className="h-5 w-5 text-violet-400" />
            内容翻译
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            本地引擎翻译已采章节, 译文另存(Translation 表 / TXT 导出), 不动原文; 支持三引擎对比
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
            {ENGINE_ORDER.map((key) => {
              const active = engine === key
              const disabled = !status?.serviceAvailable || (key === 'libre' && !libreInstalled)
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
            {engine === 'libre' && libreBooting && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                <Loader2 className="h-3 w-3 animate-spin" /> LibreTranslate 启动中…
              </span>
            )}
            {engine === 'libre' && !libreBooting && status?.libre?.ready && (
              <span className="text-xs text-emerald-400">LibreTranslate 就绪</span>
            )}
          </div>
          <p className="text-xs text-zinc-500">{engine ? ENGINE_META[engine].desc : '等待服务就绪…'}</p>
        </CardContent>
      </Card>

      {/* 翻译时段控制 */}
      <Card className="border-zinc-800 bg-zinc-900/60">
        <CardContent className="flex flex-wrap items-center gap-x-5 gap-y-3 p-4">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-400" />
            <span className="text-sm text-zinc-200">翻译时段</span>
            <Switch
              checked={schedule.enabled}
              onCheckedChange={(v) => saveSchedule({ ...schedule, enabled: v })}
              disabled={scheduleSaving}
              aria-label="限制翻译时段"
            />
            <span className="text-xs text-zinc-500">{schedule.enabled ? '仅时段内翻译(含自动入队)' : '全天候(缺省)'}</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Input
              type="time"
              className="h-8 w-28 border-zinc-700 bg-zinc-950 text-xs"
              value={schedule.start}
              disabled={!schedule.enabled}
              onChange={(e) => saveSchedule({ ...schedule, start: e.target.value || '00:00' })}
              aria-label="时段开始"
            />
            <span className="text-zinc-600">~</span>
            <Input
              type="time"
              className="h-8 w-28 border-zinc-700 bg-zinc-950 text-xs"
              value={schedule.end}
              disabled={!schedule.enabled}
              onChange={(e) => saveSchedule({ ...schedule, end: e.target.value || '00:00' })}
              aria-label="时段结束"
            />
            {scheduleSaving && <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-500" />}
          </div>
          <p className="text-[11px] text-zinc-600">支持跨午夜(如 23:00~06:00); 时段外自动暂停入队, 手动批量同样受控</p>
        </CardContent>
      </Card>

      {/* 引擎对比 — 同章同文横评 */}
      <Card className="border-zinc-800 bg-zinc-900/60">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <GitCompareArrows className="h-4 w-4 text-violet-400" />
                引擎对比
              </h3>
              <p className="mt-0.5 text-xs text-zinc-500">
                同一章原文 → 多引擎并排翻译: 效果看译文并排, 效率看耗时与字速; 执行顺序 opus → libre → hymt(慢引擎压轴)
              </p>
            </div>
          </div>

          {/* 选择区 */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              value={cmpBookId}
              onChange={(e) => pickCmpBook(e.target.value)}
              aria-label="选择对比书籍"
              className="h-9 max-w-52 rounded-md border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-200"
            >
              <option value="">选择书籍…</option>
              {rows.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <select
              value={cmpChapterId}
              onChange={(e) => viewChapterCompare(e.target.value)}
              disabled={cmpChapters.length === 0}
              aria-label="选择对比章节"
              className="h-9 max-w-72 rounded-md border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-200 disabled:opacity-40"
            >
              {cmpChapters.length === 0 ? (
                <option value="">{cmpChaptersLoading ? '章节加载中…' : '请先选择书籍'}</option>
              ) : (
                cmpChapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    第{c.idx}章 {c.title.slice(0, 22)}({c.contentLength}字)
                  </option>
                ))
              )}
            </select>
            <div className="flex items-center gap-1">
              {ENGINE_ORDER.map((key) => {
                const on = cmpEngines.has(key)
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleCmpEngine(key)}
                    aria-pressed={on}
                    className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                      on
                        ? 'border-violet-500/50 bg-violet-500/15 text-violet-300'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {ENGINE_META[key].label}
                  </button>
                )
              })}
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-400">
              <input
                type="checkbox"
                checked={cmpForce}
                onChange={(e) => setCmpForce(e.target.checked)}
                className="h-3.5 w-3.5 accent-violet-500"
              />
              忽略缓存重译
            </label>
            <Button
              size="sm"
              className="h-9 gap-1.5 bg-violet-600 text-white hover:bg-violet-500"
              disabled={!cmpChapterId || cmpEngines.size === 0 || cmpStarting || cmpJob?.status === 'running'}
              onClick={runCompare}
            >
              {cmpStarting || cmpJob?.status === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              运行对比
            </Button>
          </div>

          {/* 对比结果 */}
          {cmpJob && (
            <div className="mt-4 space-y-3">
              <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3">
                <div className="text-xs text-zinc-500">
                  第{cmpJob.chapterIdx}章 · 原文「{cmpJob.chapterTitle}」· {cmpJob.srcChars} 字
                  {cmpJob.status === 'running' && (
                    <span className="ml-2 inline-flex items-center gap-1 text-violet-300">
                      <Loader2 className="h-3 w-3 animate-spin" /> 对比进行中(hymt 全章可能需数分钟)…
                    </span>
                  )}
                </div>
                <div className="admin-scroll mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-zinc-400">
                  {stripHtml(cmpSrc?.content || cmpJob.srcContent)}
                </div>
              </div>

              <div className="grid gap-3 lg:grid-cols-3">
                {ENGINE_ORDER.map((key) => {
                  const r = cmpJob.results.find((x) => x.engine === key)
                  if (!r) return (
                    <div key={key} className="rounded-md border border-dashed border-zinc-800 p-3 text-xs text-zinc-600">
                      {ENGINE_META[key].label} · 未参与本轮对比
                    </div>
                  )
                  return (
                    <div key={key} className={`rounded-md border p-3 ${r.status === 'failed' ? 'border-red-900/60' : 'border-zinc-800'} bg-zinc-950`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-sm font-medium ${ENGINE_META[key].color}`}>{ENGINE_META[key].label}</span>
                        <span className="text-xs text-zinc-500">
                          {r.status === 'pending' && <CircleDashed className="h-3.5 w-3.5" aria-label="排队中" />}
                          {r.status === 'running' && <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" aria-label="翻译中" />}
                          {r.status === 'completed' && <CircleCheck className="h-3.5 w-3.5 text-emerald-400" aria-label="完成" />}
                          {r.status === 'failed' && <CircleX className="h-3.5 w-3.5 text-red-400" aria-label="失败" />}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-zinc-500">
                        <span>耗时 <span className="text-zinc-300">{fmtSec(r.ms)}</span></span>
                        <span>产出 <span className="text-zinc-300">{r.chars}</span> 字</span>
                        <span>字速 <span className="text-zinc-300">{r.charRate || '-'}</span> 字/s</span>
                        {r.cached && <span className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-400">缓存复用</span>}
                      </div>
                      {r.status === 'failed' ? (
                        <p className="mt-2 text-xs text-red-400">{r.error || '翻译失败'}</p>
                      ) : r.status === 'completed' ? (
                        <div className="mt-2 space-y-1.5">
                          {r.title && <p className="truncate text-xs font-medium text-zinc-300" title={r.title}>译名: {r.title}</p>}
                          <div className="admin-scroll max-h-60 overflow-y-auto whitespace-pre-wrap text-xs leading-5 text-zinc-400">
                            {stripHtml(r.content) || '(空)'}
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2 h-32 rounded bg-zinc-900/60" aria-label="等待翻译结果" />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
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
                    <th className="px-3 py-3 font-medium">译文进度{engine ? `(引擎: ${ENGINE_META[engine].label})` : '(任一引擎)'}</th>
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
              {preview
                ? `第${preview.idx ?? '?'}章 · 原文「${preview.srcTitle}」→ 译文「${preview.title}」${preview.engineLabel ? ` · 引擎: ${preview.engineLabel}` : ''}`
                : '加载中…'}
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
