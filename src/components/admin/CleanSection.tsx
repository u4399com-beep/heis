'use client'

// ============================================================
// 数据清洗 — 全局噪声模式(adPatterns)可视化管理 + 扫描 + 一键清洗
// 模式存 Setting 表, 清洗走 cleanContentHtml(含残片双遍 + 用户 adPatterns)
// ============================================================
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Sparkles, Trash2, Plus, Search, Wand2, Save, RotateCcw, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { api } from './helpers'

interface ScanResult {
  total: number
  dirty: number
  samples: { book: string; idx: number; snippet: string }[]
}
interface RunResult {
  scanned: number
  cleaned: number
  unchanged: number
  skipped: number
}

export function CleanSection() {
  const [patterns, setPatterns] = useState<string[]>([])
  const [defaults, setDefaults] = useState<string[]>([])
  const [newPattern, setNewPattern] = useState('')
  const [testText, setTestText] = useState('本章未完，点击下一页继续阅读。手机版阅读网址 m.blqiuge.cc')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [scanResult, setScanResult] = useState<ScanResult | null>(null)
  const [runResult, setRunResult] = useState<RunResult | null>(null)

  useEffect(() => {
    ;(async () => {
      try {
        const r = await api.get<{ patterns: string[]; defaults: string[] }>('/api/admin/clean')
        setPatterns(r.patterns)
        setDefaults(r.defaults)
      } catch (e: any) {
        toast.error('加载噪声模式失败: ' + (e?.message || ''))
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const addPattern = () => {
    const p = newPattern.trim()
    if (!p) return
    if (patterns.includes(p)) { toast.warning('模式已存在'); return }
    // 校验正则可编译
    try { new RegExp(p, 'gi') } catch { toast.error('正则编译失败, 请检查语法'); return }
    setPatterns([...patterns, p])
    setNewPattern('')
  }

  const removePattern = (i: number) => {
    setPatterns(patterns.filter((_, idx) => idx !== i))
  }

  const editPattern = (i: number, val: string) => {
    setPatterns(patterns.map((p, idx) => (idx === i ? val : p)))
  }

  const save = async () => {
    setSaving(true)
    try {
      const r = await api.put<{ patterns: string[] }>('/api/admin/clean', { patterns })
      setPatterns(r.patterns)
      toast.success(`已保存 ${r.patterns.length} 条噪声模式`)
    } catch (e: any) {
      toast.error('保存失败: ' + (e?.message || ''))
    } finally {
      setSaving(false)
    }
  }

  const resetDefaults = () => {
    setPatterns([...defaults])
    toast.info('已恢复默认模式(需点保存生效)')
  }

  const runScan = async () => {
    setScanning(true)
    setScanResult(null)
    try {
      const r = await api.post<ScanResult>('/api/admin/clean', { action: 'scan', patterns })
      setScanResult(r)
      toast.success(r.dirty === 0 ? '扫描完成: 无脏数据' : `扫描完成: ${r.dirty}/${r.total} 章含噪声`)
    } catch (e: any) {
      toast.error('扫描失败: ' + (e?.message || ''))
    } finally {
      setScanning(false)
    }
  }

  const runClean = async () => {
    if (scanResult && scanResult.dirty > 0) {
      if (!confirm(`将对 ${scanResult.dirty} 章含噪声内容执行清洗(全库), 继续?`)) return
    }
    setCleaning(true)
    setRunResult(null)
    try {
      const r = await api.post<RunResult>('/api/admin/clean', { action: 'run', patterns })
      setRunResult(r)
      toast.success(`清洗完成: ${r.cleaned}/${r.scanned} 章已更新`)
      // 清洗后自动复扫
      const s = await api.post<ScanResult>('/api/admin/clean', { action: 'scan', patterns })
      setScanResult(s)
    } catch (e: any) {
      toast.error('清洗失败: ' + (e?.message || ''))
    } finally {
      setCleaning(false)
    }
  }

  // 测试: 高亮命中当前模式的片段
  const testMatches = (() => {
    if (!testText) return { html: '', count: 0 }
    let count = 0
    let html = testText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    for (const p of patterns) {
      try {
        const re = new RegExp(p, 'gi')
        html = html.replace(re, (m) => { count++; return `<mark style="background:#facc15;color:#000;border-radius:2px;padding:0 2px">${m}</mark>` })
      } catch { /* skip invalid */ }
    }
    return { html, count }
  })()

  if (loading) {
    return <div className="flex items-center justify-center p-12"><Loader2 className="animate-spin" /> 加载中…</div>
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2"><Sparkles size={18} /> 数据清洗</h2>
          <p className="text-sm text-zinc-400 mt-1">管理全局噪声模式(正则), 扫描库内残留, 一键清洗全库章节正文</p>
        </div>
      </div>

      {/* 噪声模式编辑器 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>噪声模式 ({patterns.length})</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={resetDefaults} disabled={saving}>
                <RotateCcw size={14} className="mr-1" /> 恢复默认
              </Button>
              <Button size="sm" onClick={save} disabled={saving}>
                {saving ? <Loader2 size={14} className="mr-1 animate-spin" /> : <Save size={14} className="mr-1" />}
                保存模式
              </Button>
            </div>
          </CardTitle>
          <CardDescription>正则语法 (gi 标志), 命中即清除该片段。保存后对扫描/清洗/新采集生效</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {patterns.length === 0 && (
            <p className="text-sm text-zinc-500 py-2">暂无模式, 添加一条或恢复默认</p>
          )}
          <div className="space-y-1.5 max-h-72 overflow-y-auto admin-scroll">
            {patterns.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  value={p}
                  onChange={(e) => editPattern(i, e.target.value)}
                  className="font-mono text-xs h-8"
                  spellCheck={false}
                />
                <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-red-400 hover:text-red-300" onClick={() => removePattern(i)}>
                  <Trash2 size={14} />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2 pt-2 border-t border-zinc-800">
            <Input
              value={newPattern}
              onChange={(e) => setNewPattern(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPattern() } }}
              placeholder="输入正则, 回车添加 (如: 本章未完.*?下一页)"
              className="font-mono text-xs h-8"
              spellCheck={false}
            />
            <Button size="sm" variant="outline" onClick={addPattern} className="shrink-0">
              <Plus size={14} className="mr-1" /> 添加
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 模式测试器 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Search size={16} /> 模式测试</CardTitle>
          <CardDescription>输入样本文本, 实时高亮命中片段</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Textarea
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            rows={2}
            className="font-mono text-xs"
            spellCheck={false}
          />
          <div className="text-xs text-zinc-400">
            命中 <strong className="text-amber-400">{testMatches.count}</strong> 处:
          </div>
          <div className="text-sm bg-zinc-900 border border-zinc-800 rounded p-2 min-h-10" dangerouslySetInnerHTML={{ __html: testMatches.html || '<span class="text-zinc-600">无命中</span>' }} />
        </CardContent>
      </Card>

      {/* 扫描 + 清洗 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span className="flex items-center gap-2"><Wand2 size={16} /> 扫描与清洗</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={runScan} disabled={scanning || cleaning}>
                {scanning ? <Loader2 size={14} className="mr-1 animate-spin" /> : <Search size={14} className="mr-1" />}
                扫描残留
              </Button>
              <Button size="sm" onClick={runClean} disabled={cleaning || scanning}>
                {cleaning ? <Loader2 size={14} className="mr-1 animate-spin" /> : <Wand2 size={14} className="mr-1" />}
                一键清洗
              </Button>
            </div>
          </CardTitle>
          <CardDescription>扫描检测残片 + 用户模式 + 控制字符; 清洗对全库重跑 cleanContentHtml</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {scanResult && (
            <div className="flex items-center gap-3 text-sm">
              {scanResult.dirty === 0 ? (
                <span className="flex items-center gap-1.5 text-emerald-400"><CheckCircle2 size={16} /> 无脏数据 ({scanResult.total} 章已扫描)</span>
              ) : (
                <span className="flex items-center gap-1.5 text-amber-400"><AlertTriangle size={16} /> {scanResult.dirty}/{scanResult.total} 章含噪声</span>
              )}
            </div>
          )}
          {scanResult && scanResult.samples.length > 0 && (
            <div className="space-y-1 max-h-48 overflow-y-auto admin-scroll">
              <div className="text-xs text-zinc-500 mb-1">样本 (尾部片段):</div>
              {scanResult.samples.map((s, i) => (
                <div key={i} className="text-xs bg-zinc-900 border border-zinc-800 rounded px-2 py-1">
                  <span className="text-zinc-500">[{s.book} #{s.idx}]</span> <span className="text-zinc-300 font-mono">{s.snippet}</span>
                </div>
              ))}
            </div>
          )}
          {runResult && (
            <div className="text-sm border-t border-zinc-800 pt-2">
              <span className="text-emerald-400">清洗完成:</span>
              <span className="ml-2">扫描 {runResult.scanned} · 已清洗 <strong className="text-emerald-400">{runResult.cleaned}</strong> · 未变 {runResult.unchanged} · 跳过(空) {runResult.skipped}</span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
