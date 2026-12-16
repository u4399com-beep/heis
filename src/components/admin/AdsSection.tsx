'use client'

// ============================================================
// AdsSection — 广告控制工作台
// 预设广告位(行为习惯分析结论, 见 @/lib/ad-slots) × 尺寸上限 × 启停开关
// 能力: 槽位总览(每槽启用数) / 新建-编辑对话框 / 启用切换 / 删除
// 约束: 尺寸服务端钳制到槽位上限; code 型为 HTML/JS 片段(支持 <script>, 前台挂载后重执行)
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Megaphone, Inbox, Loader2, Plus, RefreshCw, Pencil, Trash2, Image as ImageIcon, Code2 } from 'lucide-react'
import { toast } from 'sonner'
import { api } from './helpers'
import { Skeleton } from '@/components/ui/skeleton'
import { AD_SLOTS, type AdSlotDef } from '@/lib/ad-slots'

interface AdRow {
  id: string
  slot: string
  name: string
  type: string
  content: string
  link: string
  width: number
  height: number
  enabled: boolean
  weight: number
  createdAt: string
}

interface AdForm {
  slot: string
  name: string
  type: 'image' | 'code'
  content: string
  link: string
  width: string
  height: string
  enabled: boolean
  weight: string
}

const EMPTY_FORM: AdForm = {
  slot: 'home_hero',
  name: '',
  type: 'image',
  content: '',
  link: '',
  width: '',
  height: '',
  enabled: true,
  weight: '1',
}

export function AdsSection() {
  const [slots, setSlots] = useState<AdSlotDef[]>(AD_SLOTS)
  const [ads, setAds] = useState<AdRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<AdForm>(EMPTY_FORM)

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ slots: AdSlotDef[]; ads: AdRow[] }>('/api/admin/ads')
      setSlots(data?.slots || AD_SLOTS)
      setAds(Array.isArray(data?.ads) ? data.ads : [])
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载广告数据失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const openCreate = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setDialogOpen(true)
  }

  const openEdit = (ad: AdRow) => {
    setEditingId(ad.id)
    setForm({
      slot: ad.slot,
      name: ad.name,
      type: ad.type === 'code' ? 'code' : 'image',
      content: ad.content,
      link: ad.link,
      width: String(ad.width || ''),
      height: String(ad.height || ''),
      enabled: ad.enabled,
      weight: String(ad.weight || 1),
    })
    setDialogOpen(true)
  }

  const submit = async () => {
    if (!form.name.trim()) { toast.error('请填写广告名称'); return }
    if (!form.content.trim()) { toast.error('请填写广告内容'); return }
    setSaving(true)
    try {
      const body = {
        slot: form.slot,
        name: form.name.trim(),
        type: form.type,
        content: form.content.trim(),
        link: form.link.trim(),
        ...(form.width !== '' ? { width: Number(form.width) } : {}),
        ...(form.height !== '' ? { height: Number(form.height) } : {}),
        enabled: form.enabled,
        weight: Number(form.weight) || 1,
      }
      if (editingId) await api.put(`/api/admin/ads/${editingId}`, body)
      else await api.post('/api/admin/ads', body)
      toast.success(editingId ? '广告已更新' : '广告已创建')
      setDialogOpen(false)
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const toggleEnabled = async (ad: AdRow) => {
    try {
      await api.put(`/api/admin/ads/${ad.id}`, { enabled: !ad.enabled })
      setAds((prev) => prev.map((a) => (a.id === ad.id ? { ...a, enabled: !ad.enabled } : a)))
      toast.success(ad.enabled ? '已停用' : '已启用')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '切换失败')
    }
  }

  const removeAd = async (ad: AdRow) => {
    if (!window.confirm(`删除广告「${ad.name}」?`)) return
    try {
      await api.del(`/api/admin/ads/${ad.id}`)
      toast.success('已删除')
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败')
    }
  }

  const activeSlotDef = slots.find((s) => s.id === form.slot)
  const bySlot = new Map<string, AdRow[]>()
  for (const ad of ads) {
    const list = bySlot.get(ad.slot) || []
    list.push(ad)
    bySlot.set(ad.slot, list)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
            <Megaphone className="h-5 w-5 text-amber-400" />
            广告控制
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            预设 7 个广告位(按阅读行为习惯设定, 含正文中部 read_mid); 全部支持 HTML/JS 代码; 无广告时展示招租占位图
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-9 gap-1.5 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
          <Button size="sm" className="h-9 gap-1.5 bg-amber-600 text-white hover:bg-amber-500" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            新建广告
          </Button>
        </div>
      </div>

      {/* 槽位总览(行为分析结论) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {slots.map((s) => {
          const list = bySlot.get(s.id) || []
          const on = list.filter((a) => a.enabled).length
          return (
            <Card key={s.id} className="border-zinc-800 bg-zinc-900/60">
              <CardContent className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-zinc-200">{s.name}</div>
                    <div className="mt-0.5 truncate text-[11px] text-zinc-500">{s.position}</div>
                  </div>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${on > 0 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-zinc-800 text-zinc-500'}`}>
                    {on}/{list.length} 启用
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-zinc-500">
                  <span>尺寸上限 <span className="text-zinc-300">{s.maxW}×{s.maxH}</span></span>
                  <span className="text-zinc-600">·</span>
                  <span className="truncate" title={s.insight}>{s.insight}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {list.length === 0 ? (
                    <span className="text-[11px] text-zinc-600">暂无广告</span>
                  ) : (
                    list.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => openEdit(a)}
                        className={`inline-flex max-w-44 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition-colors ${
                          a.enabled
                            ? 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-amber-500/50'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-600 line-through hover:text-zinc-400'
                        }`}
                        title={`点击编辑「${a.name}」`}
                      >
                        {a.type === 'code' ? <Code2 className="h-3 w-3 shrink-0" /> : <ImageIcon className="h-3 w-3 shrink-0" />}
                        <span className="truncate">{a.name}</span>
                      </button>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* 广告明细表 */}
      <Card className="border-zinc-800 bg-zinc-900/60">
        <CardContent className="p-0">
          {loading && ads.length === 0 ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="h-4 w-44" />
                  <Skeleton className="h-4 flex-1 max-w-64" />
                  <Skeleton className="ml-auto h-4 w-32" />
                </div>
              ))}
            </div>
          ) : ads.length === 0 ? (
            <div className="py-12 text-center">
              <Inbox className="mx-auto h-9 w-9 text-zinc-600" aria-hidden />
              <p className="mt-3 text-sm text-zinc-400">暂无广告, 点击右上角「新建广告」开始投放</p>
            </div>
          ) : (
            <div className="admin-scroll overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-zinc-800 text-left text-xs text-zinc-500">
                    <th className="px-4 py-3 font-medium">广告</th>
                    <th className="px-3 py-3 font-medium">广告位</th>
                    <th className="px-3 py-3 font-medium">尺寸</th>
                    <th className="px-3 py-3 font-medium">权重</th>
                    <th className="px-3 py-3 font-medium">启用</th>
                    <th className="px-3 py-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {ads.map((a) => {
                    const def = slots.find((s) => s.id === a.slot)
                    return (
                      <tr key={a.id} className="border-b border-zinc-800/70 last:border-0">
                        <td className="max-w-[280px] px-4 py-3">
                          <div className="flex items-center gap-2">
                            {a.type === 'code' ? <Code2 className="h-3.5 w-3.5 shrink-0 text-violet-400" /> : <ImageIcon className="h-3.5 w-3.5 shrink-0 text-sky-300" />}
                            <div className="min-w-0">
                              <div className="truncate font-medium text-zinc-200" title={a.name}>{a.name}</div>
                              <div className="truncate text-[11px] text-zinc-500" title={a.content}>
                                {a.type === 'code' ? '(HTML/JS 代码)' : a.content}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-zinc-400">{def?.name || a.slot}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-zinc-400">{a.width}×{a.height}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-zinc-400">{a.weight}</td>
                        <td className="px-3 py-3">
                          <Switch checked={a.enabled} onCheckedChange={() => toggleEnabled(a)} aria-label={`启用「${a.name}」`} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          <div className="inline-flex justify-end gap-1">
                            <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-100" onClick={() => openEdit(a)}>
                              <Pencil className="h-3 w-3" />
                              编辑
                            </Button>
                            <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-red-400/80 hover:text-red-300" onClick={() => removeAd(a)}>
                              <Trash2 className="h-3 w-3" />
                              删除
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

      {/* 新建/编辑对话框 */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-[min(560px,96vw)] border-zinc-800 bg-zinc-900">
          <DialogHeader>
            <DialogTitle className="text-base text-zinc-100">{editingId ? '编辑广告' : '新建广告'}</DialogTitle>
            <DialogDescription className="text-xs text-zinc-500">
              {activeSlotDef ? `${activeSlotDef.position} · 尺寸上限 ${activeSlotDef.maxW}×${activeSlotDef.maxH}` : '选择广告位'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Label className="text-xs text-zinc-400">广告位</Label>
              <select
                value={form.slot}
                onChange={(e) => setForm({ ...form, slot: e.target.value })}
                aria-label="广告位"
                className="mt-1 h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-200"
              >
                {slots.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}({s.maxW}×{s.maxH})</option>
                ))}
              </select>
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-zinc-400">广告名称</Label>
              <Input
                className="mt-1 h-9 border-zinc-700 bg-zinc-950 text-sm"
                placeholder="例: 首页横幅-某广告主-5月"
                value={form.name}
                maxLength={60}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-zinc-400">类型</Label>
              <div className="mt-1 flex gap-2">
                {(['image', 'code'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setForm({ ...form, type: t })}
                    aria-pressed={form.type === t}
                    className={`rounded-md border px-3 py-1.5 text-xs transition-colors ${
                      form.type === t
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {t === 'image' ? '图片' : 'HTML / JS 代码'}
                  </button>
                ))}
              </div>
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-zinc-400">
                {form.type === 'image' ? '图片地址(http(s) 外链或 / 开头站内路径)' : 'HTML / JS 代码(支持 <script> 脚本, 仅受信管理员录入)'}
              </Label>
              {form.type === 'code' ? (
                <textarea
                  className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-950 p-2 font-mono text-xs text-zinc-200"
                  rows={5}
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  placeholder={'<a href="https://..."><img src="https://..."></a>\n<script src="https://cdn.example.com/ad.js"></script>\n<script>document.title = "js 广告也可"</script>'}
                />
              ) : (
                <Input
                  className="mt-1 h-9 border-zinc-700 bg-zinc-950 text-sm"
                  placeholder="https://example.com/banner.jpg 或 /uploads/xxx.jpg"
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                />
              )}
            </div>
            <div className="col-span-2">
              <Label className="text-xs text-zinc-400">点击跳转链接(可选)</Label>
              <Input
                className="mt-1 h-9 border-zinc-700 bg-zinc-950 text-sm"
                placeholder="https://..."
                value={form.link}
                onChange={(e) => setForm({ ...form, link: e.target.value })}
              />
            </div>
            <div>
              <Label className="text-xs text-zinc-400">宽(留空=上限)</Label>
              <Input
                className="mt-1 h-9 border-zinc-700 bg-zinc-950 text-sm"
                type="number" min={0}
                placeholder={activeSlotDef ? String(activeSlotDef.maxW) : ''}
                value={form.width}
                onChange={(e) => setForm({ ...form, width: e.target.value })}
              />
            </div>
            <div>
              <Label className="text-xs text-zinc-400">高(留空=半高)</Label>
              <Input
                className="mt-1 h-9 border-zinc-700 bg-zinc-950 text-sm"
                type="number" min={0}
                placeholder={activeSlotDef ? String(Math.round(activeSlotDef.maxH / 2)) : ''}
                value={form.height}
                onChange={(e) => setForm({ ...form, height: e.target.value })}
              />
            </div>
            <div>
              <Label className="text-xs text-zinc-400">权重(同位多条加权随机)</Label>
              <Input
                className="mt-1 h-9 border-zinc-700 bg-zinc-950 text-sm"
                type="number" min={0} max={99}
                value={form.weight}
                onChange={(e) => setForm({ ...form, weight: e.target.value })}
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} aria-label="启用" />
                启用
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" className="border-zinc-700 bg-zinc-900 text-xs text-zinc-300" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button size="sm" className="bg-amber-600 text-xs text-white hover:bg-amber-500" onClick={submit} disabled={saving}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
