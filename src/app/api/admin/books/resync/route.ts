// 一键续采: 库内有来源书籍 → 按来源规则分组创建 library 模式增量任务
// (runner 队列=该规则下库内全部书籍, 已有章节幂等跳过, 仅补采源站新章节);
// 库内无可续采书籍 → 回退"全源续采": 为每条启用且配置了列表规则的规则
// 创建首页(第1页)范围任务, 从各源站最近更新重建/补齐书库。
// GET=预览(纯读, 供确认弹窗展示计划); POST=建任务并启动。
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { TaskRunner } from '@/lib/crawl/runner'
import { parseRuleConfig } from '@/lib/crawl/types'
import { withGuard } from '../../../_lib/http'

/** 任务活跃态(这三种状态视为"在飞", 重复一键续采时跳过对应规则防叠加) */
const ACTIVE_STATUSES = ['pending', 'running', 'paused'] as const
/** library 模式单任务队列上限(与 runner.ts LIBRARY_RESYNC_MAX 对齐, 超出提示分批) */
const LIBRARY_RESYNC_MAX = 5000

const hostOf = (u: string | null | undefined): string => {
  if (!u) return ''
  try {
    return new URL(u).hostname.toLowerCase()
  } catch {
    return ''
  }
}

interface PlanGroup {
  ruleId: string
  ruleName: string
  count: number
  /** 该组内 txt 存储书籍数(决定任务 storageMode 取多数) */
  txtCount: number
  /** 兜底路由匹配(sourceRuleId 失效, 按 sourceUrl host 对上规则)的书籍 id,
   *  POST 时回写 sourceRuleId 修复指针 */
  orphanIds: string[]
  active: boolean
}

interface PlanSources {
  ruleId: string
  ruleName: string
  active: boolean
}

interface ResyncPlan {
  mode: 'books' | 'sources'
  bookTotal: number
  unmatched: number
  /** bookTotal 中兜底路由可修复的孤儿书籍数(=各组 orphanIds 之和) */
  orphanTotal: number
  groups: PlanGroup[]
  sources: PlanSources[]
}

/** 解析一键续采计划(纯读, GET/POST 共用; POST 另行落库副作用) */
async function resolvePlan(): Promise<ResyncPlan> {
  const [books, rules, activeTasks] = await Promise.all([
    db.book.findMany({
      where: { sourceUrl: { not: '' } },
      select: { id: true, sourceUrl: true, sourceRuleId: true, storageMode: true },
      orderBy: { updatedAt: 'asc' },
    }),
    db.rule.findMany({ select: { id: true, name: true, enabled: true, config: true }, orderBy: { id: 'asc' } }),
    db.task.findMany({
      where: { status: { in: [...ACTIVE_STATUSES] } },
      select: { mode: true, ruleId: true },
    }),
  ])

  const ruleById = new Map(rules.map((r) => [r.id, r]))
  // 启用规则的域名索引: host -> ruleId[](同站多规则按 id 稳定取首, 如 aaawz 6 库
  // 共享 host; library 模式不消费 list 模板, 同站任一规则的书页/目录/正文解析一致,
  // 兜底路由安全)
  const enabledRules = rules.filter((r) => r.enabled)
  const ruleIdsByHost = new Map<string, string[]>()
  for (const r of enabledRules) {
    const rc = parseRuleConfig(r.config)
    const hosts = new Set(
      [rc.list?.urlTemplate, rc.book?.urlTemplate, rc.toc?.urlTemplate]
        .map((t) => hostOf(t))
        .filter(Boolean)
    )
    for (const h of hosts) {
      const arr = ruleIdsByHost.get(h) || []
      arr.push(r.id)
      ruleIdsByHost.set(h, arr)
    }
  }

  // 活跃任务按模式分桶: library 任务在飞 → 跳过该规则(防重复续采叠加);
  // range 任务在飞 → 回退模式下跳过该规则(用户自己的列表任务正在跑)
  const activeLibraryRuleIds = new Set(activeTasks.filter((t) => t.mode === 'library').map((t) => t.ruleId))
  const activeRangeRuleIds = new Set(activeTasks.filter((t) => t.mode === 'range').map((t) => t.ruleId))

  const groupMap = new Map<string, { count: number; txtCount: number; orphanIds: string[] }>()
  let unmatched = 0
  for (const b of books) {
    let ruleId: string | null = b.sourceRuleId && ruleById.has(b.sourceRuleId) ? b.sourceRuleId : null
    let orphan = false
    if (!ruleId) {
      // sourceRuleId 缺失/失效(规则被删 SetNull) → 按来源地址 host 兜底匹配
      const hit = ruleIdsByHost.get(hostOf(b.sourceUrl))
      if (hit && hit.length > 0) {
        ruleId = hit[0]
        orphan = true
      }
    }
    if (!ruleId || !ruleById.get(ruleId)?.enabled) {
      unmatched++
      continue
    }
    const g = groupMap.get(ruleId) || { count: 0, txtCount: 0, orphanIds: [] }
    g.count++
    if (b.storageMode === 'txt') g.txtCount++
    if (orphan) g.orphanIds.push(b.id)
    groupMap.set(ruleId, g)
  }

  const groups: PlanGroup[] = []
  for (const [ruleId, g] of groupMap) {
    groups.push({
      ruleId,
      ruleName: ruleById.get(ruleId)!.name,
      count: g.count,
      txtCount: g.txtCount,
      orphanIds: g.orphanIds,
      active: activeLibraryRuleIds.has(ruleId),
    })
  }
  groups.sort((a, b) => b.count - a.count)

  // 回退计划: 启用且配置了列表规则的来源(空库/无可续采书籍时重建书库)
  const sources: PlanSources[] = []
  for (const r of enabledRules) {
    const rc = parseRuleConfig(r.config)
    if (!rc.list?.urlTemplate) continue
    sources.push({ ruleId: r.id, ruleName: r.name, active: activeRangeRuleIds.has(r.id) })
  }

  return {
    // 有可续采分组走 books; 无分组(空库/书籍全部无可用规则)才回退 sources 重建。
    // 全部分组"在飞"仍算 books: POST 时逐组跳过并以 fail 提示"已在续采中",
    // 不降级为范围任务(那会对已续采的源叠加列表抓取)。
    mode: groups.length > 0 ? 'books' : 'sources',
    bookTotal: books.length,
    unmatched,
    orphanTotal: groups.reduce((s, g) => s + g.orphanIds.length, 0),
    groups,
    sources,
  }
}

/** GET: 一键续采计划预览(纯读无副作用) */
export async function GET() {
  return withGuard(async () => ok(await resolvePlan()))
}

/** POST: 执行一键续采 — body { autoRefresh?: boolean }(完成后每30分钟自动续采) */
export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody<{ autoRefresh?: boolean }>(req).catch(() => ({}) as { autoRefresh?: boolean })
    const autoRefresh = body?.autoRefresh === true
    const plan = await resolvePlan()

    if (plan.mode === 'books') {
      // ---- 常规: 按来源分组创建 library 增量续采任务 ----
      const created: { id: string; name: string; count: number }[] = []
      const skipped: { ruleName: string; reason: string }[] = []
      let repaired = 0
      for (const g of plan.groups) {
        if (g.active) {
          skipped.push({ ruleName: g.ruleName, reason: '该来源已在续采中' })
          continue
        }
        if (g.count > LIBRARY_RESYNC_MAX) {
          skipped.push({ ruleName: g.ruleName, reason: `库内 ${g.count} 本超过单任务上限 ${LIBRARY_RESYNC_MAX} 本, 本轮仅采前 ${LIBRARY_RESYNC_MAX} 本` })
        }
        try {
          // 兜底命中的孤儿书籍回写 sourceRuleId 修复指针(规则删除 SetNull 后重挂同域规则)
          if (g.orphanIds.length > 0) {
            const res = await db.book.updateMany({
              where: { id: { in: g.orphanIds } },
              data: { sourceRuleId: g.ruleId },
            })
            repaired += res.count
          }
          const task = await db.task.create({
            data: {
              name: `一键续采·${g.ruleName.slice(0, 60)}(${Math.min(g.count, LIBRARY_RESYNC_MAX)}本)`,
              ruleId: g.ruleId,
              mode: 'library',
              recrawlMode: 'incremental',
              // 新章节存储跟随组内多数派(txt 多则 txt), 已有章节存储不变
              storageMode: g.txtCount * 2 > g.count ? 'txt' : 'db',
              threadMin: 2,
              threadMax: 4,
              intervalMin: 600,
              intervalMax: 1800,
              smartCategory: false,
              smartComplete: true,
              autoSuggest: false,
              autoRefresh,
              refreshIntervalMin: 30,
            },
          })
          const res = await TaskRunner.instance.control(task.id, 'start')
          if (!res.ok) {
            skipped.push({ ruleName: g.ruleName, reason: `任务已创建但启动失败: ${res.message}` })
            continue
          }
          created.push({ id: task.id, name: task.name, count: g.count })
        } catch {
          skipped.push({ ruleName: g.ruleName, reason: '任务创建失败' })
        }
      }
      if (created.length === 0) return fail('没有可启动的续采任务(全部来源已在续采中或创建失败)', 400, { skipped })
      return ok({ mode: 'books', created, repaired, skipped })
    }

    // ---- 回退: 全源续采(空库/无可续采书籍) — 每条启用列表规则建首页(第1页)范围任务 ----
    const created: { id: string; name: string }[] = []
    const skipped: { ruleName: string; reason: string }[] = []
    for (const s of plan.sources) {
      if (s.active) {
        skipped.push({ ruleName: s.ruleName, reason: '该来源已有进行中的列表采集任务' })
        continue
      }
      try {
        const task = await db.task.create({
          data: {
            name: `全源续采·${s.ruleName.slice(0, 60)}`,
            ruleId: s.ruleId,
            mode: 'range',
            // listUrl 留空 → runner 回退规则自身列表模板(P1 修复语义)
            listStart: 1,
            listEnd: 1,
            recrawlMode: 'incremental',
            storageMode: 'db',
            threadMin: 2,
            threadMax: 4,
            intervalMin: 800,
            intervalMax: 2000,
            smartCategory: true,
            smartComplete: true,
            autoSuggest: true,
            autoRefresh,
            refreshIntervalMin: 30,
          },
        })
        const res = await TaskRunner.instance.control(task.id, 'start')
        if (!res.ok) {
          skipped.push({ ruleName: s.ruleName, reason: `任务已创建但启动失败: ${res.message}` })
          continue
        }
        created.push({ id: task.id, name: task.name })
      } catch {
        skipped.push({ ruleName: s.ruleName, reason: '任务创建失败' })
      }
    }
    if (created.length === 0) return fail('没有可启动的续采任务(各来源均有进行中的采集)', 400, { skipped })
    return ok({ mode: 'sources', created, skipped })
  })
}
