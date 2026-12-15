'use client'

// ============================================================
// 采集规则区块 — 列表 / 新建 / 编辑 / 复制 / 删除 / 启用开关
// 批量操作: 全选/行复选框 + 批量删除(整批原子, 被任务引用则 409)
// 极限校准: 每行「校准」入口 + 工具栏「全量校准」(CalibrateDialog, zz-c)
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ConfirmDialog } from './ConfirmDialog'
import { Copy, Download, FileCode2, Gauge, Activity, Inbox, Loader2, Pencil, Plus, RefreshCw, Trash2, Upload, BookOpen } from 'lucide-react'
import { toast } from 'sonner'
import { RuleEditor } from './RuleEditor'
import { CalibrateAllDialog, CalibrateDialog } from './CalibrateDialog'
import {
  BatchActionButton,
  BatchBar,
  BatchCheckbox,
  runBatch,
  useBatchSelection,
} from './batch'
import { api, fmtDateTime, safeJsonParse, parseRuleConfig, type RuleConfig, type RuleRow } from './helpers'
import { Skeleton } from '@/components/ui/skeleton'

export function RulesSection() {
  const [rows, setRows] = useState<RuleRow[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<RuleRow | null>(null)
  const [deleting, setDeleting] = useState<RuleRow | null>(null)
  // ---- 极限校准(zz-c): 单规则对话框 + 全量校准对话框 ----
  const [calibrating, setCalibrating] = useState<RuleRow | null>(null)
  const [calibrateAllOpen, setCalibrateAllOpen] = useState(false)

  // ---- 批量操作状态(按当前筛选结果多选) ----
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false)

  // ---- 规则导入/导出(7-A G2): 选中导出 JSON / 粘贴 JSON 导入 ----
  const [importOpen, setImportOpen] = useState(false)
  const [importJson, setImportJson] = useState('')
  const [importing, setImporting] = useState(false)

  // ---- Legado 书源导入 (as 轮): 从 yckceo URL 或 raw JSON 导入 legado 书源 ----
  const [legadoOpen, setLegadoOpen] = useState(false)
  const [legadoUrl, setLegadoUrl] = useState('')
  const [legadoJson, setLegadoJson] = useState('')
  const [legadoImporting, setLegadoImporting] = useState(false)

  // 40-B: aliveRef 守卫 — 卸载中 setState 触发 React warning; ad 轮修了 BooksSection/TasksSection/DownloadsSection/Dashboard
  const aliveRef = useRef(true)
  useEffect(() => () => { aliveRef.current = false }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<RuleRow[]>('/api/admin/rules')
      if (!aliveRef.current) return
      setRows(Array.isArray(data) ? data : [])
    } catch (e) {
      if (!aliveRef.current) return
      toast.error(e instanceof Error ? e.message : '加载规则失败')
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const toggleEnabled = async (row: RuleRow, enabled: boolean) => {
    try {
      await api.put(`/api/admin/rules/${row.id}`, { enabled })
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, enabled } : r)))
      toast.success(enabled ? `规则「${row.name}」已启用` : `规则「${row.name}」已停用`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败')
    }
  }

  const copyRule = async (row: RuleRow) => {
    try {
      await api.post('/api/admin/rules', {
        name: `${row.name} (副本)`,
        description: row.description,
        // 旧格式/损坏 JSON 兜底为默认配置, 复制不再失败
        config: safeJsonParse<RuleConfig>(row.config, parseRuleConfig(null)),
      })
      toast.success('规则已复制')
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '复制失败')
    }
  }

  const doDelete = async () => {
    if (!deleting) return
    try {
      await api.del(`/api/admin/rules/${deleting.id}`)
      toast.success(`规则「${deleting.name}」已删除`)
      setDeleting(null)
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败')
    }
  }

  const filtered = rows.filter(
    (r) =>
      !keyword.trim() ||
      r.name.toLowerCase().includes(keyword.toLowerCase()) ||
      (r.description || '').toLowerCase().includes(keyword.toLowerCase()),
  )

  // ---- 批量删除(整批原子: 任一规则被任务引用服务端整批 409 拒绝) ----
  const filteredIds = useMemo(() => filtered.map((r) => r.id), [filtered])
  const batch = useBatchSelection(filteredIds)

  const doBatchDelete = () => {
    setBatchConfirmOpen(false)
    setBatchRunning(true)
    void (async () => {
      try {
        const res = await runBatch('/api/admin/rules/batch', { action: 'delete', ids: batch.selectedOrdered }, (r) => `已删除 ${r.affected ?? 0} 条采集规则`)
        if (res) {
          batch.clearSelection()
          load()
        }
      } finally {
        setBatchRunning(false)
      }
    })()
  }

  // ---- 导出选中规则为 JSON 文件(7-A G2) ----
  const exportSelected = () => {
    const selectedRules = rows.filter((r) => batch.selected.has(r.id))
    if (selectedRules.length === 0) {
      toast.error('请先勾选要导出的规则')
      return
    }
    const payload = selectedRules.map((r) => ({
      name: r.name,
      description: r.description || '',
      config: safeJsonParse<RuleConfig>(r.config, parseRuleConfig(null)),
      enabled: r.enabled,
    }))
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), rules: payload }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `heis-rules-export-${stamp}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast.success(`已导出 ${payload.length} 条规则`)
  }

  // ---- 导入规则: 解析粘贴的 JSON, 逐条 POST 到 /api/admin/rules(7-A G2) ----
  const doImport = async () => {
    let parsed: unknown
    try {
      parsed = JSON.parse(importJson)
    } catch {
      toast.error('JSON 解析失败, 请检查格式')
      return
    }
    if (!Array.isArray(parsed)) {
      toast.error('导入数据必须是规则数组')
      return
    }
    const items = parsed.filter((it): it is { name: string; config?: unknown } => {
      if (!it || typeof it !== 'object' || Array.isArray(it)) return false
      const o = it as Record<string, unknown>
      return typeof o.name === 'string' && o.name.trim().length > 0
    })
    if (items.length === 0) {
      toast.error('未找到合法规则(每条至少需包含 name 字段)')
      return
    }
    setImporting(true)
    let okCount = 0
    let failCount = 0
    try {
      for (const it of items) {
        const o = it as Record<string, unknown>
        try {
          await api.post('/api/admin/rules', {
            name: String(o.name).slice(0, 100),
            description: typeof o.description === 'string' ? o.description : '',
            config: o.config !== undefined ? o.config : parseRuleConfig(null),
            enabled: o.enabled !== false,
          })
          okCount += 1
        } catch {
          failCount += 1
        }
      }
      if (okCount > 0) toast.success(`已导入 ${okCount} 条规则${failCount > 0 ? `, ${failCount} 条失败` : ''}`)
      else if (failCount > 0) toast.error(`全部 ${failCount} 条规则导入失败`)
      if (okCount > 0) {
        setImportOpen(false)
        setImportJson('')
        load()
      }
    } finally {
      setImporting(false)
    }
  }

  // ---- Legado 书源导入 (as 轮): 从 yckceo URL 或 raw JSON 导入 ----
  const doLegadoImport = async () => {
    if (!legadoUrl.trim() && !legadoJson.trim()) {
      toast.error('请填写书源 URL 或粘贴 JSON')
      return
    }
    setLegadoImporting(true)
    try {
      const res = await fetch('/api/admin/rules/import-legado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: legadoUrl.trim() || undefined,
          json: legadoJson.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (data.ok) {
        const { imported, skipped, total, errors } = data.data
        if (imported > 0) {
          toast.success(`成功导入 ${imported} 条规则${skipped > 0 ? `, 跳过 ${skipped} 条` : ''}${total > imported + skipped ? `, 共 ${total} 条` : ''}`)
          setLegadoOpen(false)
          setLegadoUrl('')
          setLegadoJson('')
          load()
        } else {
          toast.error(`未导入任何规则, 跳过 ${skipped} 条${errors?.length ? ': ' + errors[0] : ''}`)
        }
      } else {
        toast.error(data.message || '导入失败')
      }
    } catch (e: unknown) {
      toast.error('导入请求失败: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setLegadoImporting(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
            <FileCode2 className="h-5 w-5 text-violet-400" />
            采集规则
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">配置列表页 / 书籍页 / 目录页 / 内容页四段采集逻辑, 支持试采验证</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-9 w-48 border-zinc-700 bg-zinc-950 text-sm"
            placeholder="搜索规则…"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <Button variant="outline" size="sm" className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
            onClick={() => setCalibrateAllOpen(true)}
          >
            <Activity className="h-3.5 w-3.5" />
            全量校准
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
            onClick={() => setImportOpen(true)}
          >
            <Upload className="h-3.5 w-3.5" />
            导入规则
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
            onClick={() => setLegadoOpen(true)}
          >
            <BookOpen className="h-3.5 w-3.5" />
            导入书源URL
          </Button>
          {batch.selectedCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
              onClick={exportSelected}
            >
              <Download className="h-3.5 w-3.5" />
              导出选中({batch.selectedCount})
            </Button>
          )}
          <Button
            size="sm"
            className="h-9 gap-1.5"
            onClick={() => {
              setEditing(null)
              setEditorOpen(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建规则
          </Button>
        </div>
      </div>

      <Card className="border-zinc-800 bg-zinc-900/60">
        <CardContent className="p-0">
          {/* 批量操作条(已选>0 时出现) */}
          <BatchBar count={batch.selectedCount} onClear={batch.clearSelection} hint="任一规则被任务引用时整批拒绝">
            <BatchActionButton
              running={batchRunning}
              className="text-red-400 hover:text-red-300"
              onClick={() => setBatchConfirmOpen(true)}
            >
              <Trash2 className="h-3 w-3" />
              删除
            </BatchActionButton>
          </BatchBar>
          {loading && filtered.length === 0 ? (
            // 首次加载骨架: 6 行 6 列占位 (与表格列布局对齐), 后续刷新不闪 skeleton
            <div className="space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="h-4 w-4 shrink-0 rounded" />
                  <Skeleton className="h-4 w-40 max-w-40" />
                  <Skeleton className="h-4 flex-1 max-w-72" />
                  <Skeleton className="hidden h-4 w-12 md:block" />
                  <Skeleton className="hidden h-4 w-24 lg:block" />
                  <Skeleton className="ml-auto h-4 w-24" />
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16">
              <div className="flex flex-col items-center gap-3 text-center">
                <Inbox className="h-10 w-10 text-zinc-600" aria-hidden />
                {rows.length === 0 ? (
                  <>
                    <p className="text-sm text-zinc-400">还没有采集规则，点击「新建规则」开始配置</p>
                    <Button
                      size="sm"
                      className="h-8 gap-1.5"
                      onClick={() => {
                        setEditing(null)
                        setEditorOpen(true)
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新建规则
                    </Button>
                  </>
                ) : (
                  <p className="text-sm text-zinc-400">没有匹配「{keyword}」的规则，试试清空关键词</p>
                )}
              </div>
            </div>
          ) : (
            <div className="admin-scroll overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-zinc-800 hover:bg-transparent">
                    <TableHead className="w-9 pr-0">
                      <BatchCheckbox
                        checked={batch.allSelected}
                        indeterminate={batch.indeterminate}
                        onCheckedChange={batch.toggleAll}
                        ariaLabel="全选本页规则"
                      />
                    </TableHead>
                    <TableHead className="text-xs text-zinc-500">名称</TableHead>
                    <TableHead className="text-xs text-zinc-500">描述</TableHead>
                    <TableHead className="hidden text-xs text-zinc-500 md:table-cell">状态</TableHead>
                    <TableHead className="hidden text-xs text-zinc-500 lg:table-cell">更新时间</TableHead>
                    <TableHead className="text-right text-xs text-zinc-500">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((r) => (
                    <TableRow key={r.id} className="border-zinc-800/70">
                      <TableCell className="pr-0">
                        <BatchCheckbox
                          checked={batch.selected.has(r.id)}
                          onCheckedChange={() => batch.toggle(r.id)}
                          ariaLabel={`选择规则「${r.name}」`}
                        />
                      </TableCell>
                      <TableCell className="font-medium text-zinc-200">
                        <span className="inline-flex items-center gap-1.5">
                          {r.name}
                          {(r.description || '').includes('[内置规则') && (
                            <span
                              className="inline-flex shrink-0 items-center rounded border border-violet-500/40 bg-violet-500/10 px-1 py-px text-[10px] font-normal leading-none text-violet-300"
                              title="系统内置采集规则: 启动时自动恢复, 不可删除(可停用)"
                            >
                              内置
                            </span>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-[320px] truncate text-xs text-zinc-500" title={r.description || ''}>
                        {r.description || '-'}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <Switch checked={r.enabled} onCheckedChange={(v) => toggleEnabled(r, v)} aria-label={`启用/禁用规则 ${r.name}`} />
                      </TableCell>
                      <TableCell className="hidden text-xs text-zinc-500 lg:table-cell">{fmtDateTime(r.updatedAt)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100"
                            onClick={async () => {
                              // 列表 API 不返 config (RULE_LIST_SELECT 精简),
                              // 编辑前需拉取完整规则 (含 config)
                              try {
                                const full = await api.get<RuleRow>(`/api/admin/rules/${r.id}`)
                                setEditing(full)
                              } catch {
                                setEditing(r) // fallback 用列表行 (config 可能为空)
                              }
                              setEditorOpen(true)
                            }}
                          >
                            <Pencil className="h-3 w-3" />
                            编辑
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100"
                            onClick={() => setCalibrating(r)}
                          >
                            <Gauge className="h-3 w-3" />
                            校准
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100"
                            onClick={() => copyRule(r)}
                          >
                            <Copy className="h-3 w-3" />
                            复制
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs text-red-400/80 hover:text-red-400"
                            onClick={() => {
                              // 客户端预拦截(与服务端 403 同口径): 内置规则只允许停用
                              if ((r.description || '').includes('[内置规则')) {
                                toast.info(`「${r.name}」是系统内置采集规则, 不可删除; 如需停止使用请关闭启用开关`)
                                return
                              }
                              setDeleting(r)
                            }}
                          >
                            <Trash2 className="h-3 w-3" />
                            删除
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <RuleEditor open={editorOpen} onOpenChange={setEditorOpen} rule={editing} onSaved={load} />

      {/* 极限校准(zz-c): 打开时对话框自行 GET 恢复历史状态; running 时关闭不中断后台校准 */}
      <CalibrateDialog
        open={!!calibrating}
        onOpenChange={(v) => {
          if (!v) setCalibrating(null)
        }}
        rule={calibrating}
      />
      <CalibrateAllDialog open={calibrateAllOpen} onOpenChange={setCalibrateAllOpen} />

      {/* 批量删除确认 */}
      <ConfirmDialog
        open={batchConfirmOpen}
        onOpenChange={setBatchConfirmOpen}
        title={`确认批量删除 ${batch.selectedCount} 条规则?`}
        description="将删除所选采集规则, 该操作不可恢复。若任一规则仍被采集任务引用, 整批将被拒绝(409), 不会出现部分删除。"
        confirmText="删除"
        onConfirm={doBatchDelete}
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title="确认删除规则?"
        description={`将删除规则「${deleting?.name}」, 该操作不可恢复。已引用该规则的采集任务不受影响, 但无法再启动。`}
        confirmText="删除"
        onConfirm={doDelete}
      />

      {/* 规则导入对话框(7-A G2): 粘贴 JSON 后逐条 POST */}
      <Dialog open={importOpen} onOpenChange={(v) => { if (!v) setImportJson(''); setImportOpen(v) }}>
        <DialogContent className="sm:max-w-[min(640px,96vw)] border-zinc-800 bg-zinc-900">
          <DialogHeader>
            <DialogTitle className="text-base text-zinc-100">导入采集规则</DialogTitle>
            <DialogDescription className="text-xs text-zinc-500">
              粘贴由「导出选中」生成的 JSON(数组, 每条至少含 name 字段; 可选 description / config / enabled)。逐条创建, 单条失败不中断。
            </DialogDescription>
          </DialogHeader>
          <Textarea
            className="admin-scroll max-h-72 min-h-48 border-zinc-700 bg-zinc-950 font-mono text-xs"
            placeholder='[\n  { "name": "示例规则", "description": "...", "config": { ... }, "enabled": true }\n]'
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
          />
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="border-zinc-700 bg-transparent text-zinc-300 hover:bg-zinc-800"
              onClick={() => { setImportOpen(false); setImportJson('') }}
              disabled={importing}
            >
              取消
            </Button>
            <Button size="sm" onClick={doImport} disabled={importing || !importJson.trim()} className="gap-1.5">
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Legado 书源导入对话框 (as 轮): 从 yckceo URL 或 raw JSON 导入 */}
      <Dialog open={legadoOpen} onOpenChange={(v) => { if (!v) { setLegadoUrl(''); setLegadoJson('') }; setLegadoOpen(v) }}>
        <DialogContent className="sm:max-w-[640px] border-zinc-800 bg-zinc-900">
          <DialogHeader>
            <DialogTitle className="text-base text-zinc-100">导入 Legado 书源</DialogTitle>
            <DialogDescription className="text-xs text-zinc-500">
              从 yckceo 书源 URL (如 https://www.yckceo.com/yuedu/shuyuans/json/id/1298.json) 自动抓取并转换,
              或直接粘贴 legado 书源 JSON。选择器自动转换, @js 规则可能需手动调整。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">书源 URL (yckceo 或其他 legado 书源 JSON 地址)</label>
              <Input
                className="h-9 border-zinc-700 bg-zinc-950 text-sm"
                placeholder="https://www.yckceo.com/yuedu/shuyuans/json/id/1298.json"
                value={legadoUrl}
                onChange={(e) => setLegadoUrl(e.target.value)}
                disabled={legadoImporting}
              />
            </div>
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <div className="h-px flex-1 bg-zinc-800" />
              或粘贴 JSON
              <div className="h-px flex-1 bg-zinc-800" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">直接粘贴 legado 书源 JSON</label>
              <Textarea
                className="admin-scroll max-h-48 min-h-32 border-zinc-700 bg-zinc-950 font-mono text-xs"
                placeholder='[{ "bookSourceName": "示例", "bookSourceUrl": "https://...", "ruleSearch": {...}, ... }]'
                value={legadoJson}
                onChange={(e) => setLegadoJson(e.target.value)}
                disabled={legadoImporting}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="border-zinc-700 bg-transparent text-zinc-300 hover:bg-zinc-800"
              onClick={() => { setLegadoOpen(false); setLegadoUrl(''); setLegadoJson('') }}
              disabled={legadoImporting}
            >
              取消
            </Button>
            <Button
              size="sm"
              onClick={doLegadoImport}
              disabled={legadoImporting || (!legadoUrl.trim() && !legadoJson.trim())}
              className="gap-1.5"
            >
              {legadoImporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookOpen className="h-3.5 w-3.5" />}
              抓取并导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
