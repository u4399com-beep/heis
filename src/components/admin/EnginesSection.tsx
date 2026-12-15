'use client'

// ============================================================
// EnginesSection — 翻译引擎部署向导
// 预设三引擎卡片: 简介 / 实测优缺点 / 最低部署要求 / 一键部署(进度轮询)
// 数据: ENGINE_PRESETS(静态介绍) + /api/admin/translate/engines(部署状态/任务)
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Cpu, HardDriveDownload, MemoryStick, PackageCheck, Server, TriangleAlert, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { api } from './helpers'
import type { EnginePreset, PresetEngineId } from '@/lib/engine-presets'

interface Detected {
  deployed: boolean
  detail: string
}

interface DeployJobView {
  engine: PresetEngineId
  status: 'running' | 'done' | 'error'
  progress: number
  logTail: string[]
  error?: string
}

export function EnginesSection() {
  const [presets, setPresets] = useState<EnginePreset[]>([])
  const [detected, setDetected] = useState<Record<PresetEngineId, Detected> | null>(null)
  const [job, setJob] = useState<DeployJobView | null>(null)
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const d = await api.get<{
        presets: EnginePreset[]
        detected: Record<PresetEngineId, Detected>
        job: DeployJobView | null
      }>('/api/admin/translate/engines')
      setPresets(d?.presets || [])
      setDetected(d?.detected ?? null)
      setJob(d?.job ?? null)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载引擎数据失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // 部署进行中 2s 轮询; 平时 20s 低频(探测部署状态变化)
  useEffect(() => {
    const running = job?.status === 'running'
    const timer = setInterval(load, running ? 2000 : 20_000)
    return () => clearInterval(timer)
  }, [job?.status, load])

  const startDeployClick = async (engine: PresetEngineId) => {
    setStarting(engine)
    try {
      await api.post('/api/admin/translate/engines', { engine })
      toast.success('部署任务已启动')
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '启动部署失败')
    } finally {
      setStarting(null)
    }
  }

  if (loading && presets.length === 0) {
    return <p className="py-10 text-center text-sm text-zinc-500">加载引擎预设…</p>
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
          <Server className="h-5 w-5 text-emerald-400" />
          引擎部署
        </h2>
        <p className="mt-0.5 text-xs text-zinc-500">
          三引擎预设: 参考「实测优缺点」与「最低部署要求」选型, 一键下载部署, 部署后在「内容翻译」切换引擎
        </p>
      </div>

      {/* 部署任务进度条 */}
      {job && (
        <Card className="border-zinc-800 bg-zinc-900/60">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-medium text-zinc-200">
                部署任务 · {presets.find((p) => p.id === job.engine)?.name || job.engine}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] ${
                  job.status === 'running'
                    ? 'bg-amber-500/15 text-amber-400'
                    : job.status === 'done'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-red-500/15 text-red-400'
                }`}
              >
                {job.status === 'running' ? `进行中 ${job.progress}%` : job.status === 'done' ? '已完成' : `失败: ${job.error || ''}`}
              </span>
            </div>
            <Progress value={job.progress} className="mt-2 h-2 bg-zinc-800" aria-label="部署进度" />
            {job.logTail.length > 0 && (
              <div className="admin-scroll mt-2 max-h-28 overflow-y-auto rounded border border-zinc-800 bg-zinc-950 p-2 font-mono text-[11px] leading-5 text-zinc-400">
                {job.logTail.map((l, i) => (
                  <div key={i} className="truncate" title={l}>{l}</div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {presets.map((p) => {
          const det = detected?.[p.id]
          const isRunning = job?.status === 'running'
          return (
            <Card key={p.id} className="flex flex-col border-zinc-800 bg-zinc-900/60">
              <CardContent className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-base font-semibold text-zinc-100">{p.name}</div>
                    <div className="mt-0.5 truncate text-[11px] text-zinc-500">{p.vendor}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${
                      det?.deployed ? 'bg-emerald-500/15 text-emerald-400' : 'bg-zinc-800 text-zinc-500'
                    }`}
                  >
                    {det?.deployed ? '已部署' : '未部署'}
                  </span>
                </div>

                <p className="mt-2 text-xs leading-5 text-zinc-400">{p.tagline}</p>

                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-zinc-300">质量: {p.quality}</span>
                  <span className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-zinc-300">速度: {p.speed}</span>
                </div>

                <div className="mt-3 space-y-2 text-xs">
                  <div>
                    <div className="flex items-center gap-1 font-medium text-emerald-400"><PackageCheck className="h-3.5 w-3.5" />优点</div>
                    <ul className="mt-1 space-y-0.5 text-zinc-400">
                      {p.pros.map((x) => <li key={x} className="leading-5">· {x}</li>)}
                    </ul>
                  </div>
                  <div>
                    <div className="flex items-center gap-1 font-medium text-amber-400"><TriangleAlert className="h-3.5 w-3.5" />缺点</div>
                    <ul className="mt-1 space-y-0.5 text-zinc-400">
                      {p.cons.map((x) => <li key={x} className="leading-5">· {x}</li>)}
                    </ul>
                  </div>
                </div>

                <div className="mt-3 rounded border border-zinc-800 bg-zinc-950 p-2 text-[11px] leading-5">
                  <div className="mb-1 font-medium text-zinc-300">最低部署要求</div>
                  <div className="flex items-start gap-1 text-zinc-400"><MemoryStick className="mt-0.5 h-3 w-3 shrink-0 text-sky-300" />内存: {p.requirements.ram}</div>
                  <div className="flex items-start gap-1 text-zinc-400"><HardDriveDownload className="mt-0.5 h-3 w-3 shrink-0 text-sky-300" />磁盘: {p.requirements.disk}</div>
                  <div className="flex items-start gap-1 text-zinc-400"><Cpu className="mt-0.5 h-3 w-3 shrink-0 text-sky-300" />CPU: {p.requirements.cpu}</div>
                  {p.requirements.network && (
                    <div className="flex items-start gap-1 text-zinc-400"><Zap className="mt-0.5 h-3 w-3 shrink-0 text-sky-300" />网络: {p.requirements.network}</div>
                  )}
                </div>

                <div className="mt-auto pt-3">
                  <div className="text-[11px] text-zinc-500">部署方式: {p.deployKind} · 预计 {p.eta}</div>
                  {det && (
                    <div className="mt-0.5 truncate text-[11px] text-zinc-500" title={det.detail}>状态: {det.detail}</div>
                  )}
                  <Button
                    size="sm"
                    className="mt-2 h-8 w-full text-xs"
                    variant={det?.deployed ? 'outline' : 'default'}
                    disabled={isRunning || starting !== null || det?.deployed === true}
                    onClick={() => startDeployClick(p.id)}
                  >
                    {starting === p.id ? '启动中…' : det?.deployed ? '已部署' : '一键部署'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
