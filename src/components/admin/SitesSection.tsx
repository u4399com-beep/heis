'use client'

// ============================================================
// 站群系统 — 站点卡片 + TDK/SEO/GEO 编辑 + 默认站点
// 批量操作: 卡片多选 + 批量删除(默认站保护)/换主题/设偏移量/加入·移出链轮
// (共享批量设施 batch.tsx; 链轮动作走 sites/batch wheel)
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ConfirmDialog } from './ConfirmDialog'
import { AdminField } from './AdminField'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Check, Download, Globe, Inbox, Loader2, Pencil, Plus, RefreshCw, Star, Trash2, Activity } from 'lucide-react'
import { toast } from 'sonner'
import { createSiteSchema, firstZodError } from '@/lib/validation'
import {
  BatchActionButton,
  BatchBar,
  BatchCheckbox,
  runBatch,
  useBatchSelection,
} from './batch'
import { api, type SiteRow } from './helpers'
import { Skeleton } from '@/components/ui/skeleton'
import { PSEUDO_STYLES, styleOf, pseudoExample, type PseudoViewKey } from '@/lib/pseudo-styles'
import { SEO_PRESETS, seoPresetOf, seoPresetExample, SEO_PRESET_DEFAULT_ID } from '@/lib/seo-presets'
import { AI_BOTS, AI_BOTS_DEFAULT, aiBotsList } from '@/lib/ai-bots'

interface SiteTheme {
  id: string
  name: string
  layout: string
  dark: boolean
  preview: [string, string, string]
}

interface SiteForm {
  name: string
  domain: string
  themeId: string
  title: string
  description: string
  keywords: string
  icbm: string
  geoRegion: string
  geoPlacename: string
  offset: number
  pseudoStatic: string
  seoPreset: string
  lang: string
  aiIndex: boolean
  aiBots: string
  isDefault: boolean
  status: boolean
  inLinkWheel: boolean
}

const emptyForm: SiteForm = {
  name: '',
  domain: '',
  themeId: 'aurora',
  title: '',
  description: '',
  keywords: '',
  icbm: '35.86166,104.195397',
  geoRegion: 'CN',
  geoPlacename: '中国',
  offset: 0,
  pseudoStatic: 'query',
  seoPreset: SEO_PRESET_DEFAULT_ID,
  lang: 'zh-CN',
  aiIndex: true,
  aiBots: AI_BOTS_DEFAULT,
  isDefault: false,
  status: true,
  inLinkWheel: true,
}

export function SitesSection() {
  const [sites, setSites] = useState<SiteRow[]>([])
  const [themes, setThemes] = useState<SiteTheme[]>([])
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SiteRow | null>(null)
  const [form, setForm] = useState<SiteForm>(emptyForm)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<SiteRow | null>(null)
  // ---- 批量操作状态(共享设施; 默认站删除由服务端跳过并附 skipped) ----
  const siteIds = useMemo(() => sites.map((s) => s.id), [sites])
  const batch = useBatchSelection(siteIds)
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false)
  const [pendingTheme, setPendingTheme] = useState('')
  const [pendingOffset, setPendingOffset] = useState('')
  // ---- 批量伪静态: 下拉待应用的风格 id ----
  const [pendingPseudo, setPendingPseudo] = useState('')
  // ---- 批量 SEO 预设: 下拉待应用的预设 id ----
  const [pendingSeo, setPendingSeo] = useState('')
  // ---- 健康检查状态 (Task 23-A 新功能): 单次探活进行中的站点 ID 集合 ----
  const [healthChecking, setHealthChecking] = useState<Set<string>>(new Set())

  // 40-B: aliveRef 守卫 — 卸载中 setState 触发 React warning (load + checkHealth 同步加守)
  const aliveRef = useRef(true)
  useEffect(() => () => { aliveRef.current = false }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [ss, ts] = await Promise.all([api.get<SiteRow[]>('/api/admin/sites'), api.get<SiteTheme[]>('/api/admin/themes')])
      if (!aliveRef.current) return
      setSites(Array.isArray(ss) ? ss : [])
      setThemes(Array.isArray(ts) ? ts : [])
    } catch (e) {
      if (!aliveRef.current) return
      toast.error(e instanceof Error ? e.message : '加载站点失败')
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const themeOf = (id: string) => themes.find((t) => t.id === id)

  const openCreate = () => {
    setEditing(null)
    setForm(emptyForm)
    setDialogOpen(true)
  }

  const openEdit = (s: SiteRow) => {
    setEditing(s)
    setForm({
      name: s.name,
      domain: s.domain,
      themeId: s.themeId,
      title: s.title,
      description: s.description,
      keywords: s.keywords,
      icbm: s.icbm,
      geoRegion: s.geoRegion,
      geoPlacename: s.geoPlacename,
      offset: s.offset,
      pseudoStatic: s.pseudoStatic || 'query',
      seoPreset: s.seoPreset || SEO_PRESET_DEFAULT_ID,
      lang: s.lang || 'zh-CN',
      aiIndex: s.aiIndex !== false,
      aiBots: s.aiBots || AI_BOTS_DEFAULT,
      isDefault: s.isDefault,
      status: s.status,
      inLinkWheel: s.inLinkWheel ?? true,
    })
    setDialogOpen(true)
  }

  const save = async () => {
    // zod 预检: name/domain 必填 + 域名正则 + ICBM 坐标格式 + 各字段长度上限
    const result = createSiteSchema.safeParse(form)
    const err = firstZodError(result)
    if (err) {
      toast.error(err)
      return
    }
    setSaving(true)
    try {
      const body = { ...form, domain: form.domain.trim().toLowerCase() }
      if (editing) {
        await api.put(`/api/admin/sites/${editing.id}`, body)
        toast.success('站点已更新')
      } else {
        await api.post('/api/admin/sites', body)
        toast.success('站点已创建')
      }
      setDialogOpen(false)
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const toggleStatus = async (s: SiteRow, status: boolean) => {
    try {
      await api.put(`/api/admin/sites/${s.id}`, { status })
      setSites((rs) => rs.map((r) => (r.id === s.id ? { ...r, status } : r)))
      toast.success(status ? `站点「${s.name}」已启用` : `站点「${s.name}」已停用`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败')
    }
  }

  const doDelete = async () => {
    if (!deleting) return
    try {
      await api.del(`/api/admin/sites/${deleting.id}`)
      toast.success(`站点「${deleting.name}」已删除`)
      setDeleting(null)
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败')
    }
  }

  // ---- 批量动作: 统一走 runBatch(成功→清选+刷新; 默认站删除由服务端跳过并附 skipped) ----
  const runSitesBatch = async (body: Record<string, unknown>, describe: (r: { affected?: number }) => string) => {
    setBatchRunning(true)
    try {
      const res = await runBatch('/api/admin/sites/batch', { ids: batch.selectedOrdered, ...body }, (r) => describe(r))
      if (res) {
        batch.clearSelection()
        load()
      }
      return res
    } finally {
      setBatchRunning(false)
    }
  }

  const doBatchDelete = () => {
    setBatchConfirmOpen(false)
    void runSitesBatch({ action: 'delete' }, (r) => `已删除 ${r.affected ?? 0} 个站点`)
  }

  const doBatchWheel = (inLinkWheel: boolean) => {
    void runSitesBatch(
      { action: 'wheel', payload: { inLinkWheel } },
      (r) => `已${inLinkWheel ? '加入' : '移出'}站群链轮 ${r.affected ?? 0} 个站点`
    )
  }

  const doBatchTheme = () => {
    if (!pendingTheme) return
    const theme = themes.find((t) => t.id === pendingTheme)
    void runSitesBatch(
      { action: 'theme', payload: { themeId: pendingTheme } },
      (r) => `已将 ${r.affected ?? 0} 个站点切换到「${theme?.name || pendingTheme}」主题`
    )
  }

  const doBatchOffset = () => {
    const offset = Math.max(0, Math.trunc(Number(pendingOffset) || 0))
    void runSitesBatch(
      { action: 'offset', payload: { offset } },
      (r) => `已将 ${r.affected ?? 0} 个站点的书库偏移量设为 ${offset}`
    )
  }

  // 批量应用伪静态风格(服务端校验注册表白名单)
  const doBatchPseudo = () => {
    if (!pendingPseudo) return
    const st = styleOf(pendingPseudo)
    void runSitesBatch(
      { action: 'pseudostatic', payload: { pseudoStatic: pendingPseudo } },
      (r) => `已将 ${r.affected ?? 0} 个站点的伪静态规则设为「${st.name}」`
    )
  }

  // 批量应用 SEO 预设(服务端校验 12 套预设注册表)
  const doBatchSeo = () => {
    if (!pendingSeo) return
    const p = seoPresetOf(pendingSeo)
    void runSitesBatch(
      { action: 'seopreset', payload: { seoPreset: pendingSeo } },
      (r) => `已将 ${r.affected ?? 0} 个站点的 SEO 预设设为「${p.name}」`
    )
  }

  // GEO: 切换单个 AI 爬虫勾选(维护 form.aiBots 逗号表, 注册表顺序稳定序列化);
  // 全不勾 = 关闭总开关的活儿(空表入库会被消毒回退全量), 故保底留 1 个
  const toggleAiBot = (token: string) => {
    const cur = new Set(aiBotsList(form.aiBots))
    if (cur.has(token)) {
      if (cur.size <= 1) {
        toast.error('至少需放行一个 AI 爬虫; 屏蔽全部请直接关闭「AI 收录」总开关')
        return
      }
      cur.delete(token)
    } else {
      cur.add(token)
    }
    const ordered = AI_BOTS.filter((b) => cur.has(b.token)).map((b) => b.token)
    setForm({ ...form, aiBots: ordered.join(',') })
  }

  // ---- 单站健康检查 (Task 23-A 新功能): 调 /api/admin/sites/[id]/health HEAD 探活 ----
  // 5s 超时; 站点 loopback 直接 reachable: false; toast 反馈"✅ 站点可达 (code, ms)" 或 "❌ 站点不可达: <error>"
  const checkHealth = async (s: SiteRow) => {
    if (healthChecking.has(s.id)) return
    setHealthChecking((prev) => new Set(prev).add(s.id))
    try {
      const data = await api.get<{ reachable: boolean; statusCode: number; responseTimeMs: number; error?: string }>(
        `/api/admin/sites/${s.id}/health`
      )
      if (data.reachable) {
        toast.success(`✅ 站点可达 (${data.statusCode}, ${data.responseTimeMs}ms)`, { description: `「${s.name}」 ${s.domain}` })
      } else {
        const reason = data.error || (data.statusCode === 0 ? '网络层失败或本地地址' : `HTTP ${data.statusCode}`)
        toast.error(`❌ 站点不可达: ${reason}`, { description: `「${s.name}」 ${s.domain}` })
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '健康检查请求失败')
    } finally {
      setHealthChecking((prev) => {
        const next = new Set(prev)
        next.delete(s.id)
        return next
      })
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
            <Globe className="h-5 w-5 text-violet-400" />
            站群系统
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">每个站点绑定独立主题与偏移量, TDK/SEO/GEO 独立配置</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
          <Button size="sm" className="h-9 gap-1.5" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            新建站点
          </Button>
        </div>
      </div>

      {/* 批量操作条(已选>0 时出现) */}
      <BatchBar count={batch.selectedCount} onClear={batch.clearSelection} hint="默认站点删除将被跳过">
        <BatchActionButton
          running={batchRunning}
          className="text-red-400 hover:text-red-300"
          onClick={() => setBatchConfirmOpen(true)}
        >
          <Trash2 className="h-3 w-3" />
          删除
        </BatchActionButton>
        <BatchActionButton
          running={batchRunning}
          className="text-emerald-400 hover:text-emerald-300"
          onClick={() => doBatchWheel(true)}
          title="所选站点参与站群链轮(页脚互链)"
        >
          加入链轮
        </BatchActionButton>
        <BatchActionButton
          running={batchRunning}
          className="text-zinc-300 hover:text-zinc-100"
          onClick={() => doBatchWheel(false)}
          title="所选站点退出站群链轮"
        >
          移出链轮
        </BatchActionButton>
        <Select value={pendingTheme} onValueChange={setPendingTheme}>
          <SelectTrigger className="h-7 w-36 border-zinc-700 bg-zinc-950 text-xs">
            <SelectValue placeholder="切换主题模板" />
          </SelectTrigger>
          <SelectContent>
            {themes.map((t) => (
              <SelectItem key={t.id} value={t.id} className="text-xs">
                <span className="flex items-center gap-2">
                  <span className="flex overflow-hidden rounded-sm border border-zinc-700">
                    {t.preview.map((c, i) => (
                      <span key={i} className="h-3 w-3" style={{ backgroundColor: c }} />
                    ))}
                  </span>
                  {t.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <BatchActionButton running={batchRunning} disabled={!pendingTheme} className="text-violet-400 hover:text-violet-300" onClick={doBatchTheme}>
          应用主题
        </BatchActionButton>
        <Input
          type="number"
          min={0}
          className="h-7 w-24 border-zinc-700 bg-zinc-950 text-xs"
          placeholder="偏移量"
          value={pendingOffset}
          onChange={(e) => setPendingOffset(e.target.value)}
        />
        <BatchActionButton running={batchRunning} className="text-violet-400 hover:text-violet-300" onClick={doBatchOffset}>
          应用偏移
        </BatchActionButton>
        <Select value={pendingPseudo} onValueChange={setPendingPseudo}>
          <SelectTrigger className="h-7 w-40 border-zinc-700 bg-zinc-950 text-xs" aria-label="批量设置伪静态规则">
            <SelectValue placeholder="伪静态规则" />
          </SelectTrigger>
          <SelectContent className="admin-scroll max-h-64">
            {PSEUDO_STYLES.map((st) => (
              <SelectItem key={st.id} value={st.id} className="text-xs">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate">{st.name}</span>
                  <span className="max-w-56 truncate font-mono text-[10px] text-zinc-500" title={pseudoExample(st.id)}>
                    {pseudoExample(st.id)}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <BatchActionButton running={batchRunning} disabled={!pendingPseudo} className="text-violet-400 hover:text-violet-300" onClick={doBatchPseudo}>
          应用伪静态
        </BatchActionButton>
        <Select value={pendingSeo} onValueChange={setPendingSeo}>
          <SelectTrigger className="h-7 w-40 border-zinc-700 bg-zinc-950 text-xs" aria-label="批量设置 SEO 预设">
            <SelectValue placeholder="SEO 预设" />
          </SelectTrigger>
          <SelectContent className="admin-scroll max-h-64">
            {SEO_PRESETS.map((p) => (
              <SelectItem key={p.id} value={p.id} className="text-xs">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span className="truncate">{p.name}</span>
                    {p.geo && <span className="rounded bg-emerald-900/60 px-1 text-[9px] text-emerald-300">GEO</span>}
                  </span>
                  <span className="max-w-56 truncate text-[10px] text-zinc-500" title={seoPresetExample(p.id)}>
                    {seoPresetExample(p.id)}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <BatchActionButton running={batchRunning} disabled={!pendingSeo} className="text-emerald-400 hover:text-emerald-300" onClick={doBatchSeo}>
          应用预设
        </BatchActionButton>
      </BatchBar>

      {loading && sites.length === 0 ? (
        // 首次加载骨架: 6 张站点卡占位 (与卡片网格布局对齐), 后续刷新不闪 skeleton
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} className="border-zinc-800 bg-zinc-900/60">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Skeleton className="h-4 w-4 rounded" />
                    <div className="space-y-1.5">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-3 w-24" />
                    </div>
                  </div>
                  <Skeleton className="h-5 w-9 rounded-full" />
                </div>
                <Skeleton className="h-8 w-full" />
                <div className="space-y-1.5">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-3/4" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
                <div className="flex justify-between border-t border-zinc-800 pt-3">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-6 w-24" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : sites.length === 0 ? (
        <Card className="border-zinc-800 bg-zinc-900/60">
          <CardContent className="py-16">
            <div className="flex flex-col items-center gap-3 text-center">
              <Inbox className="h-10 w-10 text-zinc-600" aria-hidden />
              <p className="text-sm text-zinc-400">还没有站点，点击右上角「新建站点」创建第一个</p>
              <Button size="sm" variant="outline" className="h-8 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" />
                新建站点
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {sites.map((s) => {
              const theme = themeOf(s.themeId)
              return (
                <Card key={s.id} className={`border-zinc-800 bg-zinc-900/60 ${s.status ? '' : 'opacity-60'}`}>
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <div className="pt-0.5">
                          <BatchCheckbox
                            checked={batch.selected.has(s.id)}
                            onCheckedChange={() => batch.toggle(s.id)}
                            ariaLabel={`选择站点「${s.name}」`}
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium text-zinc-100">{s.name}</span>
                            {s.isDefault && (
                              <Badge className="border-transparent bg-amber-500/15 text-[10px] text-amber-400">
                                <Star className="mr-0.5 h-2.5 w-2.5" />
                                默认
                              </Badge>
                            )}
                            {s.inLinkWheel === false && (
                              <Badge variant="outline" className="border-zinc-700 bg-zinc-950 text-[10px] text-zinc-500">
                                链轮关
                              </Badge>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-xs text-zinc-500">{s.domain}</div>
                        </div>
                      </div>
                      <Switch checked={s.status} onCheckedChange={(v) => toggleStatus(s, v)} aria-label={`启用/禁用站点 ${s.name}`} />
                    </div>

                  {theme && (
                    <div className="mt-3 flex items-center gap-2">
                      <div className="flex overflow-hidden rounded border border-zinc-700">
                        {theme.preview.map((c, i) => (
                          <span key={i} className="h-4 w-6" style={{ backgroundColor: c }} />
                        ))}
                      </div>
                      <Badge variant="outline" className="border-zinc-700 bg-zinc-950 text-[10px] text-zinc-300">
                        {theme.name} · {theme.layout}
                        {theme.dark ? ' · 暗色' : ''}
                      </Badge>
                    </div>
                  )}

                  {/* 伪静态规则: 非 query 风格高亮显示名称 + 书籍页示例; query 为默认不加徽标 */}
                  {s.pseudoStatic && s.pseudoStatic !== 'query' && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5" title={styleOf(s.pseudoStatic).desc}>
                      <Badge variant="outline" className="border-teal-700/60 bg-teal-950/40 text-[10px] text-teal-300">
                        伪静态 · {styleOf(s.pseudoStatic).name}
                      </Badge>
                      <span className="truncate font-mono text-[10px] text-zinc-500">{pseudoExample(s.pseudoStatic)}</span>
                    </div>
                  )}

                  {/* SEO 预设 + GEO(AI 收录) 徽标: 非 classic 显示预设名; AI 状态一目了然 */}
                  {((s.seoPreset && s.seoPreset !== 'classic') || s.aiIndex === false) && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {s.seoPreset && s.seoPreset !== 'classic' && (
                        <Badge
                          variant="outline"
                          className="border-emerald-700/60 bg-emerald-950/40 text-[10px] text-emerald-300"
                          title={seoPresetOf(s.seoPreset).desc}
                        >
                          SEO · {seoPresetOf(s.seoPreset).name}
                        </Badge>
                      )}
                      {s.aiIndex === false && (
                        <Badge variant="outline" className="border-zinc-700 bg-zinc-950 text-[10px] text-zinc-500">
                          AI 收录关
                        </Badge>
                      )}
                    </div>
                  )}

                  <div className="mt-3 space-y-1 text-xs text-zinc-500">
                    <div className="truncate" title={s.title}>
                      <span className="text-zinc-600">T:</span> {s.title || '-'}
                    </div>
                    <div className="line-clamp-2" title={s.description}>
                      <span className="text-zinc-600">D:</span> {s.description || '-'}
                    </div>
                    <div className="truncate" title={s.keywords}>
                      <span className="text-zinc-600">K:</span> {s.keywords || '-'}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-zinc-800 pt-3">
                    <span className="font-mono text-xs text-zinc-400">offset {s.offset}</span>
                    <div className="flex gap-0.5">
                      <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100" onClick={() => openEdit(s)}>
                        <Pencil className="h-3 w-3" />
                        编辑
                      </Button>
                      {/* Task 23-A 新功能: 单站健康检查 — HEAD 探活站点域名, 5s 超时, toast 反馈结果 */}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-emerald-400/80 hover:text-emerald-400"
                        title={`探活「${s.name}」域名可达性 (5s 超时)`}
                        disabled={healthChecking.has(s.id)}
                        onClick={() => checkHealth(s)}
                      >
                        {healthChecking.has(s.id) ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Activity className="h-3 w-3" />
                        )}
                        健康检查
                      </Button>
                      {/* Task 12-A 新功能: 全站书籍 CSV 导出 — 新 tab 打开流式 CSV 下载 */}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-violet-400/80 hover:text-violet-400"
                        title={`导出「${s.name}」全站书籍为 CSV`}
                        onClick={() => window.open(`/api/admin/sites/${s.id}/export`, '_blank')}
                      >
                        <Download className="h-3 w-3" />
                        导出 CSV
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-red-400/80 hover:text-red-400"
                        disabled={s.isDefault}
                        title={s.isDefault ? '默认站点不可删除' : '删除'}
                        onClick={() => setDeleting(s)}
                      >
                        <Trash2 className="h-3 w-3" />
                        删除
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* 编辑对话框 */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="admin-scroll max-h-[92vh] sm:max-w-[min(680px,96vw)] overflow-y-auto border-zinc-800 bg-zinc-900">
          <DialogHeader>
            <DialogTitle className="text-base text-zinc-100">{editing ? '编辑站点' : '新建站点'}</DialogTitle>
            <DialogDescription className="text-xs text-zinc-500">TDK 用于前台 meta 标签, 偏移量使各站点书库切片不同, 伪静态规则决定该站 URL 形态, SEO 预设决定各页标题/描述拼法, GEO 决定 AI 引擎收录</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <AdminField label="站点名称 *">
              <Input className="h-9 border-zinc-700 bg-zinc-950 text-sm" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </AdminField>
            <AdminField label="域名 *">
              <Input
                className="h-9 border-zinc-700 bg-zinc-950 font-mono text-xs"
                placeholder="www.example.com"
                value={form.domain}
                onChange={(e) => setForm({ ...form, domain: e.target.value })}
              />
            </AdminField>
            <AdminField label="前台主题">
              <Select value={form.themeId} onValueChange={(v) => setForm({ ...form, themeId: v })}>
                <SelectTrigger className="h-9 border-zinc-700 bg-zinc-950 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {themes.map((t) => (
                    <SelectItem key={t.id} value={t.id} className="text-sm">
                      <span className="flex items-center gap-2">
                        <span className="flex overflow-hidden rounded-sm border border-zinc-700">
                          {t.preview.map((c, i) => (
                            <span key={i} className="h-3 w-3" style={{ backgroundColor: c }} />
                          ))}
                        </span>
                        {t.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </AdminField>
            <AdminField
              label={<>伪静态规则 <span className="text-zinc-600">内置 12 种 URL 形态</span></>}
              className="sm:col-span-2"
            >
              <Select value={form.pseudoStatic || 'query'} onValueChange={(v) => setForm({ ...form, pseudoStatic: v })}>
                <SelectTrigger className="h-9 border-zinc-700 bg-zinc-950 text-sm" aria-label="伪静态规则">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="admin-scroll max-h-72">
                  {PSEUDO_STYLES.map((st) => (
                    <SelectItem key={st.id} value={st.id} className="text-sm">
                      <span className="flex min-w-0 flex-col gap-0.5 py-0.5">
                        <span className="flex items-center gap-2">
                          <span className="truncate">{st.name}</span>
                          {st.id === 'query' && (
                            <span className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-400">默认</span>
                          )}
                        </span>
                        <span className="truncate text-[11px] text-zinc-500">{st.desc}</span>
                        <span
                          className="max-w-72 truncate font-mono text-[10px] text-teal-400/80"
                          title={['book', 'read', 'category'].map((v) => pseudoExample(st.id, v as PseudoViewKey)).join('  ')}
                        >
                          {(['book', 'read', 'category'] as PseudoViewKey[]).map((v) => pseudoExample(st.id, v)).join('  ')}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                按站点选择 URL 形态, 影响站内导航 / canonical / sitemap / 链轮跨站书籍链。切换即生效, 无需重启。超长搜索词/标签会自动回退查询串地址(溢出防护)。
              </p>
            </AdminField>
            <AdminField
              label={<>SEO 预设 <span className="text-zinc-600">内置 12 套 TDK 模板</span></>}
              className="sm:col-span-2"
            >
              <Select value={form.seoPreset || SEO_PRESET_DEFAULT_ID} onValueChange={(v) => setForm({ ...form, seoPreset: v })}>
                <SelectTrigger className="h-9 border-zinc-700 bg-zinc-950 text-sm" aria-label="SEO 预设">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="admin-scroll max-h-72">
                  {SEO_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id} className="text-sm">
                      <span className="flex min-w-0 flex-col gap-0.5 py-0.5">
                        <span className="flex items-center gap-2">
                          <span className="truncate">{p.name}</span>
                          {p.id === SEO_PRESET_DEFAULT_ID && (
                            <span className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-400">默认</span>
                          )}
                          {p.geo && (
                            <span className="rounded bg-emerald-900/60 px-1 text-[10px] text-emerald-300">GEO 强化</span>
                          )}
                        </span>
                        <span className="truncate text-[11px] text-zinc-500">{p.desc}</span>
                        <span className="max-w-72 truncate font-mono text-[10px] text-emerald-400/80" title={seoPresetExample(p.id)}>
                          {seoPresetExample(p.id)}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                决定首页/书籍/阅读/搜索/标签/分类六类页面的 title 与 description 拼法；SSR 与前台水合后同预设同结果。
              </p>
            </AdminField>
            <AdminField label={<>前台预设语种 <span className="text-zinc-600">列表/详情/搜索/阅读按此语种取对应版本</span></>}>
              <Select value={form.lang || 'zh-CN'} onValueChange={(v) => setForm({ ...form, lang: v })}>
                <SelectTrigger className="h-9 border-zinc-700 bg-zinc-950 text-sm" aria-label="前台预设语种">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="admin-scroll max-h-48">
                  <SelectItem value="zh-CN" className="text-sm">简体中文(源文, 缺省)</SelectItem>
                  <SelectItem value="zh-TW" className="text-sm">繁體中文(OpenCC 实时转换)</SelectItem>
                  <SelectItem value="en" className="text-sm">English(Translation 库, 需先批量翻译)</SelectItem>
                </SelectContent>
              </Select>
              <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                简→繁即时转换不入库; 简→英为落库翻译(管理端「内容翻译」先批量生成), 未翻译内容回退简体。
              </p>
            </AdminField>
            <AdminField label={<>书库偏移量 <span className="text-zinc-600">不同站点展示不同切片</span></>}>
              <Input
                type="number"
                min={0}
                max={10000}
                className="h-9 border-zinc-700 bg-zinc-950 text-sm"
                value={form.offset}
                onChange={(e) => setForm({ ...form, offset: Math.min(10000, Math.max(0, Number(e.target.value) || 0)) })}
                onBlur={(e) => {
                  const clamped = Math.min(10000, Math.max(0, Math.trunc(Number(e.target.value)) || 0))
                  if (clamped !== form.offset) setForm({ ...form, offset: clamped })
                }}
              />
            </AdminField>
            <AdminField label="SEO 标题 (T)" className="sm:col-span-2">
              <Input className="h-9 border-zinc-700 bg-zinc-950 text-sm" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="默认使用站点名称" />
            </AdminField>
            <AdminField label="SEO 描述 (D)" className="sm:col-span-2">
              <Textarea className="admin-scroll max-h-28 min-h-16 border-zinc-700 bg-zinc-950 text-sm" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </AdminField>
            <AdminField label="SEO 关键词 (K)" className="sm:col-span-2">
              <Input className="h-9 border-zinc-700 bg-zinc-950 text-sm" value={form.keywords} onChange={(e) => setForm({ ...form, keywords: e.target.value })} placeholder="逗号分隔" />
            </AdminField>
            {/* GEO: AI 引擎收录设置(生成式引擎优化) — robots.txt 按此输出 AI 爬虫规则 */}
            <div className="rounded-md border border-emerald-900/50 bg-emerald-950/10 p-3 sm:col-span-2">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                    AI 收录 (GEO)
                    <span className="rounded bg-emerald-900/60 px-1 py-px text-[9px] text-emerald-300">生成式引擎优化</span>
                  </div>
                  <div className="mt-0.5 text-[10px] leading-relaxed text-zinc-600">
                    放行 AI 爬虫抓取, 使 ChatGPT / Perplexity / Claude / 豆包等能收录与引用本站内容; 同时输出 /llms.txt 内容入口与 SSR 结构化数据。关闭后 robots.txt 对全部 AI 爬虫 Disallow。
                  </div>
                </div>
                <Switch checked={form.aiIndex} onCheckedChange={(v) => setForm({ ...form, aiIndex: v })} aria-label="AI 收录总开关" />
              </div>
              {form.aiIndex && (
                <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {AI_BOTS.map((b) => {
                    const on = aiBotsList(form.aiBots).includes(b.token)
                    return (
                      <button
                        type="button"
                        key={b.token}
                        onClick={() => toggleAiBot(b.token)}
                        className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                          on ? 'border-emerald-700/50 bg-emerald-950/30' : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
                        }`}
                        aria-pressed={on}
                        aria-label={`放行 ${b.token}`}
                      >
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className={`font-mono text-[11px] ${on ? 'text-emerald-300' : 'text-zinc-500'}`}>{b.token}</span>
                            <span className="text-[10px] text-zinc-600">{b.company}</span>
                          </span>
                          <span className="block truncate text-[10px] text-zinc-600">{b.note}</span>
                        </span>
                        <span className={`h-2 w-2 shrink-0 rounded-full ${on ? 'bg-emerald-400' : 'bg-zinc-700'}`} aria-hidden />
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <AdminField label="ICBM 坐标">
              <Input className="h-9 border-zinc-700 bg-zinc-950 font-mono text-xs" value={form.icbm} onChange={(e) => setForm({ ...form, icbm: e.target.value })} placeholder="35.86166,104.195397" />
            </AdminField>
            <div className="grid grid-cols-2 gap-3">
              <AdminField label="geo.region">
                <Input className="h-9 border-zinc-700 bg-zinc-950 text-sm" value={form.geoRegion} onChange={(e) => setForm({ ...form, geoRegion: e.target.value })} />
              </AdminField>
              <AdminField label="geo.placename">
                <Input className="h-9 border-zinc-700 bg-zinc-950 text-sm" value={form.geoPlacename} onChange={(e) => setForm({ ...form, geoPlacename: e.target.value })} />
              </AdminField>
            </div>
            <div className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950/60 px-3 py-2 sm:col-span-1">
              <div>
                <div className="text-xs font-medium text-zinc-300">设为默认站点</div>
                <div className="text-[10px] text-zinc-600">保存后自动取消其他默认</div>
              </div>
              <Switch checked={form.isDefault} onCheckedChange={(v) => setForm({ ...form, isDefault: v })} />
            </div>
            <div className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950/60 px-3 py-2 sm:col-span-1">
              <div>
                <div className="text-xs font-medium text-zinc-300">启用站点</div>
                <div className="text-[10px] text-zinc-600">停用后前台不渲染该站点</div>
              </div>
              <Switch checked={form.status} onCheckedChange={(v) => setForm({ ...form, status: v })} />
            </div>
            <div className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950/60 px-3 py-2 sm:col-span-2">
              <div>
                <div className="text-xs font-medium text-zinc-300">参与站群链轮</div>
                <div className="text-[10px] text-zinc-600">关闭后其他站点页脚链轮不再指向本站(不影响本站页脚展示)</div>
              </div>
              <Switch checked={form.inLinkWheel} onCheckedChange={(v) => setForm({ ...form, inLinkWheel: v })} />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" className="border-zinc-700 bg-transparent text-zinc-300 hover:bg-zinc-800" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button size="sm" onClick={save} disabled={saving} className="gap-1.5">
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              保存站点
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量删除确认 */}
      <ConfirmDialog
        open={batchConfirmOpen}
        onOpenChange={setBatchConfirmOpen}
        title={`确认批量删除 ${batch.selectedCount} 个站点?`}
        description="将删除所选站点配置, 书库数据不受影响。默认站点不可删除, 将被自动跳过。"
        confirmText="删除"
        onConfirm={doBatchDelete}
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title="确认删除站点?"
        description={`将删除站点「${deleting?.name}」(${deleting?.domain}), 书库数据不受影响。`}
        confirmText="删除"
        onConfirm={doDelete}
      />
    </div>
  )
}
