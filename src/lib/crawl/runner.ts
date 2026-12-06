// ============================================================
// 多线程采集任务运行器 (进程内单例)
// - 随机线程数范围 / 随机间隔范围 (每批次动态抽取)
// - 立即执行 / 暂停 / 停止 / 在线调节线程与间隔
// - 完全覆盖重采集 & 只增量更新
// - 单本 & 范围(列表页起止) 采集
// - 存储模式: 数据库 | TXT文件
// ============================================================
import { db } from '@/lib/db'
import { type RuleConfig, type TocItem, type FetchConfig, parseRuleConfig, sanitizeFetchConfig } from './types'
import { fetchPage, fetchBinary, checkBrowser, type FetchResult, effectiveHostGateLimit } from './fetcher'
import { acquireHostGate, releaseHostGate, reportHostSuccess, reportHostFailure, reportHostRateLimited, hostGateSnapshot, hostGateKeyOf } from './hostgate'
import { parseList, parseBook, parseToc, parseContent, parseJsonBody, absolutize } from './parser'
import { cleanContentHtml, cleanIntro, cleanChapterTitle, cleanTextField } from './cleaner'
import { shingles, jaccard } from './compare'
import { reorderToc } from './sorter'
import { saveChapterTxt, saveCoverWebp, saveContentImage, deleteBookTxt, ensureDirs } from './storage'
import { smartCategory, smartCompleteDetect } from './smart'
import { fetchSuggestKeywords, mergeSuggestWords } from './suggest'
import { autoTranslateBook } from '@/lib/translate'

type ControlAction = 'start' | 'pause' | 'stop'

/** 59-A: 批量 DB 写 buffer 条目 —— 章节正文写入收集结构, 用于 $transaction 批量 flush */
interface PendingWrite {
  chId: string
  q: { chId?: string; title: string; url: string; volume: string; idx: number }
  rel: string | null
  cleaned: string
  plainLen: number
  storage: 'db' | 'txt'
  contentStatus: string  // ok | empty | truncated | failed
  contentLength: number  // 实际正文长度(字符数)
  sourceRuleId: string   // 采到本条的规则 ID(多源追踪)
}

interface TaskRuntime {
  paused: boolean
  stopped: boolean
  running: boolean
  /** 运行代数: 每次全新 start 自增; 旧一轮循环检测到漂移即自行退出 */
  epoch: number
}

interface TaskProgress {
  phase: 'idle' | 'discovery' | 'book' | 'toc' | 'content' | 'done'
  phaseNote?: string
  discovered: number
  booksDone: number
  booksTotal: number
  tocTotal: number
  contentDone: number
  contentTotal: number
  currentBook?: string
  lastThread?: number
  lastInterval?: number
  engineStats?: Record<string, number>
}

interface TaskStats {
  booksCreated: number
  booksUpdated: number
  chaptersCreated: number
  chaptersUpdated: number
  coversSaved: number
  errors: number
  suggestWords: number
  /** 正文内嵌图片本地化计数(对标关关 DownImage) */
  imagesSaved?: number
}

function emptyProgress(): TaskProgress {
  return { phase: 'idle', discovered: 0, booksDone: 0, booksTotal: 0, tocTotal: 0, contentDone: 0, contentTotal: 0 }
}
function emptyStats(): TaskStats {
  return { booksCreated: 0, booksUpdated: 0, chaptersCreated: 0, chaptersUpdated: 0, coversSaved: 0, errors: 0, suggestWords: 0 }
}

/** tt-c: 任务级连续错误熔断阈值 —— 连续 N 个真实章节失败(超时/抓取异常)即中止本书并上抛,
 *  任务转 error 终态(autoRefresh 自动重试自愈)。20 的量级: 正常抖动(单章偶败)远够不着,
 *  站点改版/被全量拦截时 2~3 个批次内即熔断, 不再硬敲 */
const CIRCUIT_ERROR_LIMIT = 20

/** zz-b: 429 限流特征(blocked 壳页体内容, 大小写不敏感)——命中走限流冷却(reportHostRateLimited)
 *  而非连败降额链; 403/验证码等其余特征维持既有降额链不变 */
const RATE_LIMIT_HINT_RE = /429|rate[ _-]?limit|too many requests/i

/** 66: 自适应加速(采集效率) —— 站点稳定时主动降低 minGapMs, 提升吞吐。
 *  现有 61 退避链只在【失败】时把 interval 放大(backoffMultiplier>1), 站点健康时
 *  interval 恒等于用户配的 baseInterval 不放松 —— 800 章@2000ms 配置 = 1600s 下限,
 *  即便站点其实能扛 1000ms 节奏也不松手。本层补"加速"侧: 自连续无错章节累计到阈值
 *  起逐档下调 effective interval(0.8→0.6→0.45 三档), 任意失败立即归零回原始节奏。
 *  安全设计: ① 只在 consecutiveErrs=0 时累计(successCount>0 已隐含) ② 失败立即归零
 *  与 61 退避链形成"慢加急退"对偶(站点抖动一秒即回基线) ③ 下限钳 300ms 防异常加速
 *  ④ 不改 baseInterval(在线调参/DB 配置语义不变), 仅乘入 effective interval
 *  ⑤ 不影响 batchSize 推导(基于 effective interval, 降到 <3000 时 4x 预取自动启用)
 *  调参(效率优化轮): 阈值 50→25(更快探测到站点健康), 档位 [0.85,0.7,0.6]→[0.8,0.6,0.45]
 *  (更激进降速; 0.45 档在 1000ms 基线 = 450ms 间隔, 仍高于多数源站 WAF 容忍下限) */
const SPEEDUP_SUCCESS_THRESHOLD = 25
const SPEEDUP_FLOOR_MS = 300
const SPEEDUP_MULTIPLIERS = [1.0, 0.8, 0.6, 0.45] as const

// ---------- 智能调度 off-peak (Task 18-A) ----------
// Task 13-A 在 TaskDialog 加了「仅夜间运行 (23:00-07:00)」UI 开关, 持久化到 task.fetchConfig
// JSON 的 offPeak 布尔字段。runner 之前一直 TODO 未消费 —— 这里补上:
//   - parseOffPeakConfig: 解析 fetchConfig JSON, 容忍脏/空/缺字段, 返回带默认值的结构
//   - computeOffPeakDelayMs: 计算下一次自动刷新应等待的毫秒数 (跨午夜区间正确处理)
interface OffPeakConfig {
  offPeak: boolean
  offPeakStart: number
  offPeakEnd: number
}

const DEFAULT_OFF_PEAK_START = 23
const DEFAULT_OFF_PEAK_END = 7

/** 从 task.fetchConfig JSON 字符串解析 off-peak 配置 (容错: 脏 JSON/缺字段/类型错一律回退默认) */
function parseOffPeakConfig(fetchConfig: string | null | undefined): OffPeakConfig {
  const fallback: OffPeakConfig = { offPeak: false, offPeakStart: DEFAULT_OFF_PEAK_START, offPeakEnd: DEFAULT_OFF_PEAK_END }
  if (!fetchConfig) return fallback
  try {
    const obj = JSON.parse(fetchConfig) as Record<string, unknown>
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return fallback
    const start = typeof obj.offPeakStart === 'number' && Number.isFinite(obj.offPeakStart) && obj.offPeakStart >= 0 && obj.offPeakStart < 24
      ? Math.floor(obj.offPeakStart)
      : DEFAULT_OFF_PEAK_START
    const end = typeof obj.offPeakEnd === 'number' && Number.isFinite(obj.offPeakEnd) && obj.offPeakEnd >= 0 && obj.offPeakEnd < 24
      ? Math.floor(obj.offPeakEnd)
      : DEFAULT_OFF_PEAK_END
    return { offPeak: obj.offPeak === true, offPeakStart: start, offPeakEnd: end }
  } catch {
    return fallback
  }
}

/**
 * 智能调度 off-peak 延迟计算 (Task 18-A):
 * 解析当前小时是否落在 [offPeakStart, offPeakEnd) 区间内, 命中即返回 defaultDelayMs (按原计划
 * delayMin 分钟后刷新); 未命中即返回到下一个 offPeakStart 时刻的毫秒数 (推迟到夜间再跑)。
 *
 * 时区口径(48-A 澄清): 使用服务器本地时区(getHours/setHours 均为 local time, 非 UTC)。
 * 单机部署场景管理员配置 offPeakStart=23 即"本地 23:00 起采", 服务器与管理员同域时语义直白;
 * 若服务器部署在 UTC 时区而管理员按 +8 配置, 需相应偏移配置值。Docker 容器内应设 TZ 环境变量
 * 与管理员预期一致(install.sh 已设 TZ=Asia/Shanghai)。
 *
 * 跨午夜区间 (offPeakStart > offPeakEnd, 如 23-7):
 *   - currentHour >= offPeakStart (e.g. 23): 命中 (前半夜) → defaultDelayMs
 *   - currentHour <  offPeakEnd   (e.g. 3):  命中 (后半夜) → defaultDelayMs
 *   - offPeakEnd <= currentHour < offPeakStart (e.g. 14): 未命中 → 等到今日 offPeakStart
 *
 * 不跨午夜区间 (offPeakStart < offPeakEnd, 如 10-18):
 *   - currentHour ∈ [start, end): 命中 → defaultDelayMs
 *   - currentHour < start: 未命中 → 等到今日 start
 *   - currentHour >= end: 未命中 → 等到明日 start
 *
 * 区间零长度 (start === end): 视为未启用 → 永远返回 defaultDelayMs (无意义区间不阻塞)
 */
function computeOffPeakDelayMs(
  currentHour: number,
  offPeakStart: number,
  offPeakEnd: number,
  defaultDelayMs: number,
  now: Date = new Date(),
): number {
  // 跨午夜区间命中条件: hour >= start OR hour < end
  if (offPeakStart > offPeakEnd) {
    if (currentHour >= offPeakStart || currentHour < offPeakEnd) return defaultDelayMs
  } else if (offPeakStart < offPeakEnd) {
    if (currentHour >= offPeakStart && currentHour < offPeakEnd) return defaultDelayMs
  } else {
    // start === end: 零长度区间, 视为禁用 → 永远返回 defaultDelayMs
    return defaultDelayMs
  }
  // 区间外: 计算到下一个 offPeakStart 时刻
  const next = new Date(now)
  next.setHours(offPeakStart, 0, 0, 0)
  // 不跨午夜形态下, 若今日 start 已过 (currentHour >= start), 推到明天
  if (offPeakStart < offPeakEnd && currentHour >= offPeakStart) {
    next.setDate(next.getDate() + 1)
  }
  // 跨午夜形态走到这里必然 currentHour < offPeakStart (前分支已 return), 今日 start 仍在未来, 不需 +1
  const ms = next.getTime() - now.getTime()
  return Math.max(0, ms)
}

// ---------- 全局单例 ----------
const globalForRunner = globalThis as unknown as { __novelTaskRunner?: TaskRunner }

export class TaskRunner {
  /** 单例创建时刻(新进程首次访问时的时间戳): recoverOnBoot 只回收早于它的孤儿任务 */
  readonly createdAt = Date.now()
  private runtimes = new Map<string, TaskRuntime>()
  /** 自动刷新定时器: 任务终态后按 refreshIntervalMin 重启; stop/delete 时清除 */
  private refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** rr-c2: control 每 task 串行化链(键=taskId, 值=队尾 promise; 尾 settles 后自删防无界增长) */
  private controlChains = new Map<string, Promise<unknown>>()
  /** 日志计数器(5-A): 仅当计数到 50 的倍数时跑 trim 检查, 把 4 次 DB roundtrip 摊销 50 倍 */
  private logCounters = new Map<string, number>()

  static get instance(): TaskRunner {
    if (!globalForRunner.__novelTaskRunner) {
      globalForRunner.__novelTaskRunner = new TaskRunner()
    }
    return globalForRunner.__novelTaskRunner
  }

  /** autoRefresh 开启且任务处于终态时, delayMin 分钟后自动重新采集(jj-e 实时更新)
   *  Task 18-A: 当 task.fetchConfig.offPeak=true 时, 若当前时间在 off-peak 区间外则推迟到下一个
   *  offPeakStart 时刻再跑(避开白天高峰, 仅夜间 23:00-07:00 采集); 区间内仍按 delayMin 分钟原计划。
   *  调用方需传 fetchConfig 字符串以便解析 off-peak 配置; 未传时退回原行为(立即按 delayMin 排定)。 */
  scheduleAutoRefresh(taskId: string, delayMin: number, taskName = '', fetchConfig?: string | null) {
    this.cancelAutoRefresh(taskId)
    const defaultMs = Math.max(0, Math.round(delayMin * 60_000))
    const cfg = parseOffPeakConfig(fetchConfig)
    let ms: number
    let scheduleLabel: string
    if (cfg.offPeak) {
      const now = new Date()
      ms = computeOffPeakDelayMs(now.getHours(), cfg.offPeakStart, cfg.offPeakEnd, defaultMs, now)
      if (ms === defaultMs) {
        // 命中夜间区间 → 按 delayMin 原计划(秒级显示精确, 分钟级显示分钟数)
        scheduleLabel = delayMin >= 1 ? `${Math.round(delayMin)} 分钟` : `${Math.round(ms / 1000)} 秒`
      } else {
        // 区间外 → 推迟到下一个 offPeakStart; 显示「X 小时后 (HH:00 起)」便于管理员判断
        const hours = ms / 3_600_000
        const hh = String(cfg.offPeakStart).padStart(2, '0')
        scheduleLabel = `${hours >= 1 ? hours.toFixed(1) : Math.round(ms / 60000)} 小时后 (${hh}:00 起)`
      }
    } else {
      ms = defaultMs
      scheduleLabel = delayMin >= 1 ? `${Math.round(delayMin)} 分钟` : `${Math.round(ms / 1000)} 秒`
    }
    const timer = setTimeout(async () => {
      this.refreshTimers.delete(taskId)
      // 触发时复核: 任务仍存在/autoRefresh 仍开/未在运行/仍处终态(期间被 stop/pause 则放弃)
      try {
        const t = await db.task.findUnique({ where: { id: taskId } })
        if (!t || !t.autoRefresh || this.isRunning(taskId) || !['done', 'error', 'stopped'].includes(t.status)) return
        await this.log(taskId, 'info', `⟳ 自动刷新触发, 重新开始采集「${t.name}」`)
        const res = await this.control(taskId, 'start')
        if (!res.ok) await this.log(taskId, 'warn', `⟳ 自动刷新启动失败: ${res.message}`)
      } catch { /* 任务已删除等 */ }
    }, Math.max(0, ms))
    // bun/node 的 timeout 在进程内不阻止退出(无 unref 场景需求), 但避免持旧引用: Map 记录便于清除
    this.refreshTimers.set(taskId, timer)
    if (taskName) {
      this.log(taskId, 'info', `⟳ 已排定自动刷新: ${scheduleLabel}后重新采集「${taskName}」`).catch(() => {})
    }
  }

  /** 清除自动刷新定时器(stop/delete/手动关闭时) */
  cancelAutoRefresh(taskId: string) {
    const timer = this.refreshTimers.get(taskId)
    if (timer) {
      clearTimeout(timer)
      this.refreshTimers.delete(taskId)
    }
  }

  /** 任务删除后回收进程内 runtime/控制链/定时器/日志计数器(5-A): 防 runtimes Map 无界增长 */
  forgetRuntime(taskId: string) {
    this.runtimes.delete(taskId)
    this.controlChains.delete(taskId)
    this.cancelAutoRefresh(taskId)
    this.logCounters.delete(taskId)
  }

  isRunning(taskId: string): boolean {
    return this.runtimes.get(taskId)?.running || false
  }

  /** 恢复启动时标记: 之前running的任务标记为paused
   *  修复: 原实现被 stats 接口懒触发, 会把【本进程内刚合法启动】的任务也误判为重启孤儿强制暂停;
   *  现在每进程生命周期只执行一次, 且只回收 updatedAt 早于单例创建时刻的孤儿任务
   *  37-A: db.task.findMany 加 take: 100 上限(运行态/autoRefresh 终态任务实际量级远小于此,
   *  但防异常状态(无数 running 任务堆积/管理面板误操作批量改状态)导致单次加载行过多拖慢启动 */
  async recoverOnBoot() {
    try {
      const g = globalForRunner as unknown as { __novelRecoveredAt?: number }
      if (g.__novelRecoveredAt) return // 本进程已执行过(防 HMR 重触发误伤)
      g.__novelRecoveredAt = Date.now()
      // HMR 防误伤: 仅回收「最近 5 分钟无更新」的 running 任务。
      // 活跃任务每批次(~4-12s)更新 updatedAt; 5 分钟内有更新 = 在跑;
      // HMR/进程重启后 recoverOnBoot 重跑时, 活跃任务 updatedAt 在 5 分钟内 → 不误停。
      // 真正的僵尸(进程挂了 > 5 分钟才重启) updatedAt 远超 5 分钟 → 正确回收。
      const staleThreshold = new Date(Date.now() - 5 * 60_000)
      const stale = await db.task.findMany({
        where: { status: 'running', updatedAt: { lt: staleThreshold } },
        take: 100,
      })
      for (const t of stale) {
        await db.task.update({ where: { id: t.id }, data: { status: 'stopped' } })
        await this.log(t.id, 'warn', '服务重启, 任务已复位为停止, 可点击启动恢复采集')
      }
      // jj-e: 重启后恢复 autoRefresh 任务的定时刷新(进程内 timer 随进程消失; 终态任务重新排定)
      // Task 18-A: select 加上 fetchConfig 字段, 透传给 scheduleAutoRefresh 以消费 off-peak 配置
      const autoTasks = await db.task.findMany({
        where: { autoRefresh: true, status: { in: ['done', 'error', 'stopped'] } },
        select: { id: true, name: true, refreshIntervalMin: true, fetchConfig: true },
        take: 200,
      })
      for (const t of autoTasks) {
        this.scheduleAutoRefresh(t.id, t.refreshIntervalMin, '', t.fetchConfig)
        await this.log(t.id, 'info', `⟳ 服务已重启, 自动刷新已恢复排定(${t.refreshIntervalMin} 分钟后重新采集)`).catch(() => {})
      }
    } catch { /* 表不存在等 */ }
  }

  async log(taskId: string, level: 'info' | 'success' | 'warn' | 'error', message: string) {
    try {
      await db.taskLog.create({ data: { taskId, level, message: message.slice(0, 1500) } })
      // 限制日志量: 保留最近3000条。
      // 5-A 性能: 原实现每条 log 都跑 count+findMany+deleteMany 4 次 DB roundtrip, 活跃任务
      // (每秒数条 log)在 SQLite 单写串行下严重拖慢整库。改为按 50 次摊销: 仅在 counter
      // 为 50 的倍数时跑 trim 检查, 平均每条 log 仅 ~0.08 次 DB roundtrip (4/50), 50 倍降幅。
      const counter = (this.logCounters.get(taskId) || 0) + 1
      this.logCounters.set(taskId, counter)
      if (counter % 50 === 0) {
        const count = await db.taskLog.count({ where: { taskId } })
        if (count > 3000) {
          const oldest = await db.taskLog.findMany({
            where: { taskId },
            orderBy: { id: 'asc' },
            take: count - 3000,
            select: { id: true },
          })
          if (oldest.length) {
            await db.taskLog.deleteMany({ where: { id: { in: oldest.map((o) => o.id) } } })
          }
        }
      }
    } catch { /* ignore */ }
  }

  async control(taskId: string, action: ControlAction): Promise<{ ok: boolean; message: string }> {
    // rr-c2 修复(control 状态写乱序): 并发 control(stop/start) 的 db.task.update 状态写
    // 不保证按调用序提交(SQLite 连接池多连接/busy 重试非FIFO), 探针 probe-rr-c2-control-race
    // 20 轮实锤 3 轮 update('stopped') 晚于 update('running') 提交 → 新一轮循环批次头
    // live.status==='stopped' DB 守卫自杀, 任务卡 stopped(verify-ll-c-runner Part4 的
    // 21/4 即此根因)。修法: 每 task 临界区串行化 —— 入队时机=调用时刻(同步, 先于任何
    // await), stop 的整段 body(含状态写+日志)完成后 start#2 才开始, 状态写调用序=提交序;
    // 与 ll-c epoch 双循环窗口修复互补(那边修内存 epoch 绑定, 这边修 DB 状态写序)。
    // 单次 control 失败不阻断后续(链上吞错); 尾 settles 自删 Map 项防长任务无界增长。
    const prev = this.controlChains.get(taskId) ?? Promise.resolve()
    const run = prev.then(() => this.controlInner(taskId, action))
    const tail = run.catch(() => {})
    this.controlChains.set(taskId, tail)
    void tail.then(() => {
      if (this.controlChains.get(taskId) === tail) this.controlChains.delete(taskId)
    })
    return run
  }

  private async controlInner(taskId: string, action: ControlAction): Promise<{ ok: boolean; message: string }> {
    const task = await db.task.findUnique({ where: { id: taskId } })
    if (!task) return { ok: false, message: '任务不存在' }
    const rt = this.runtimes.get(taskId) || { paused: false, stopped: false, running: false, epoch: 0 }

    switch (action) {
      case 'start': {
        // 57-A: 僵尸运行态自愈 —— runtimes Map 无此任务条目(进程重启后新单例/HMR 重建/
        // recoverOnBoot 异步未完成时用户立即点开始) 但 DB 仍标记 running/pending 时, 视为
        // 旧实例遗留的孤儿状态。先把 DB 复位为 stopped 再走正常启动流程, 避免与"任务已在
        // 运行中"分支相互矛盾(recoverOnBoot 只在进程首次加载跑一次, HMR 重建单例后
        // __novelRecoveredAt 全局守卫不重跑, 此处兜底该窗口; pending 是 control route 在
        // 终态→start 时写入的中间态, runtimes 无条目说明 runner 还没接管, 同样视作孤儿)。
        // 注: rt 此处要么是 runtimes.get 的真实条目, 要么是 {running:false} 兜底空对象;
        // !this.runtimes.has(taskId) 精确区分"Map 无条目"与"有条目但 running=false"(后者
        // 是正常停止态, 无需复位 DB)
        if (!rt.running && !this.runtimes.has(taskId) && (task.status === 'running' || task.status === 'pending')) {
          await db.task.update({ where: { id: taskId }, data: { status: 'stopped' } }).catch(() => {})
          task.status = 'stopped'
          await this.log(taskId, 'warn', '检测到僵尸运行状态(进程重启/HMR 重建单例), 已复位为停止并重新启动').catch(() => {})
        }
        if (rt.running) {
          if (rt.paused) {
            rt.paused = false
            await db.task.update({ where: { id: taskId }, data: { status: 'running' } })
            await this.log(taskId, 'success', '▶ 任务已恢复运行')
            return { ok: true, message: '已恢复' }
          }
          return { ok: false, message: '任务已在运行中' }
        }
        // 新启动(修复: stop→立刻 start 时, 旧一轮循环可能还卡在 fetch/sleep 里未退出,
        // 必须自增 epoch 让它自行终止, 否则新旧两个循环会并发采集同一任务)
        rt.epoch = (rt.epoch || 0) + 1
        rt.running = true
        rt.paused = false
        rt.stopped = false
        this.runtimes.set(taskId, rt)
        await db.task.update({ where: { id: taskId }, data: { status: 'running' } })
        await this.log(taskId, 'success', `▶ 任务启动 [${task.name}] 模式:${task.mode === 'single' ? '单本' : '范围'} 重采:${task.recrawlMode === 'full' ? '完全覆盖' : '增量更新'} 存储:${task.storageMode === 'db' ? '数据库' : 'TXT文件'} 线程:${task.threadMin}~${task.threadMax} 间隔:${task.intervalMin}~${task.intervalMax}ms`)
        // 异步执行, 不阻塞API
        this.executeTask(taskId).catch(async (e) => {
          // 5-A: 服务端日志留一份原始堆栈(原仅落 taskLog, 服务端控制台无副本, 排查需翻 DB)
          console.error('[runner] task crash:', e)
          await this.log(taskId, 'error', `任务异常终止: ${e?.message || e}`)
          await db.task.update({ where: { id: taskId }, data: { status: 'error' } }).catch(() => {})
        })
        return { ok: true, message: '已启动' }
      }
      case 'pause': {
        if (!rt.running) return { ok: false, message: '任务未在运行' }
        rt.paused = true
        await db.task.update({ where: { id: taskId }, data: { status: 'paused' } })
        await this.log(taskId, 'warn', '⏸ 任务已暂停')
        return { ok: true, message: '已暂停' }
      }
      case 'stop': {
        rt.stopped = true
        rt.paused = false
        rt.running = false
        this.runtimes.set(taskId, rt)
        // jj-e: 手动停止视为用户明确意图, 同时取消已排定的自动刷新
        this.cancelAutoRefresh(taskId)
        await db.task.update({ where: { id: taskId }, data: { status: 'stopped' } })
        await this.log(taskId, 'warn', '⏹ 任务已停止(自动刷新已取消)')
        return { ok: true, message: '已停止' }
      }
    }
  }

  /** 每批次从DB读取最新任务配置(支持在线调节线程/间隔/模式) */
  private async loadConfig(taskId: string) {
    const task = await db.task.findUnique({ where: { id: taskId }, include: { rule: true } })
    if (!task) return null
    return {
      task,
      rule: parseRuleConfig(task.rule.config),
      fetchOverride: parseFetchOverride(task.fetchConfig),
      threads: () => randInt(clampMin(task.threadMin, task.threadMax), task.threadMax),
      interval: () => randInt(clampMin(task.intervalMin, task.intervalMax), task.intervalMax),
    }
  }

  // ================== 主执行流 ==================
  private async executeTask(taskId: string) {
    // ll-c 修复(epoch 取消窗口): rt/myEpoch 绑定必须【同步在函数入口】完成 —— 原先在
    // await ensureDirs() + await loadConfig() 两个真实异步点(fs.mkdir×3/db 查询, 毫秒级)
    // 【之后】才读 rt.epoch, 此窗口内 stop→start#2(epoch++)会让旧循环绑定【新一轮】epoch,
    // isStale() 永假 → 新旧双循环并发采集同一任务(重复请求压力/建行冲突/进度互踩)。
    // control('start') 同步段先 runtimes.set 再调本函数, 入口 rt 必在; 与 jj-d
    // crawlOneBook 传入绑定同思路, 从根上关闭最后一个绑定窗口
    const rt = this.runtimes.get(taskId)
    if (!rt) return // control('start') 必先 set, 纯防御
    const myEpoch = rt.epoch
    // 本轮已作废判断: 新一轮 start 会自增 epoch, 旧循环在所有检查点看到漂移即退出
    const isStale = () => rt.epoch !== myEpoch
    // zz-d 修复(running 标志泄漏): ensureDirs/loadConfig 与 `!cfg` 提前返回原先都在下方
    // try 之外 —— 二者抛错(磁盘/DB 故障)或任务恰在启动窗口被删(loadConfig 返回 null)
    // 时 finally 不执行, rt.running 永久卡 true: 活任务后续 start 恒被"任务已在运行中"
    // 拒绝(只能手动 stop 解锁)。移入 try 由 finally 统一收尾(epoch 判定不变, 仅清本代
    // 标志); 抛错改走本函数自有 catch 落 error 终态, 终态语义与原 control('start') 外层
    // catch 一致(且经 isStale 门控, 不误伤换代后的新循环)
    let cfg: Awaited<ReturnType<TaskRunner['loadConfig']>> = null
    try {
      await ensureDirs()
      cfg = await this.loadConfig(taskId)
      if (!cfg) return
      const progress: TaskProgress = { ...emptyProgress(), ...safeJson(cfg.task.progress) }
      const stats: TaskStats = { ...emptyStats(), ...safeJson(cfg.task.stats) }
      // ---------- 发现书籍URL ----------
      let bookQueue: string[] = []
      // ll-c2: 列表页已提取的书籍字段随行保存(key=absolutized bookUrl) — 部分源站 detail
      // 端点不稳定(番茄聚合API 2026-09-02 实测 data.data 空对象), detail 字段全空时不至于
      // 落到 URL 片段书名(修前入库《api/detail》); single 模式无列表字段, 兜底链零回归
      const listFields = new Map<string, { name?: string; author?: string; intro?: string; category?: string }>()
      if (cfg.task.mode === 'single') {
        let singleUrl = cfg.task.bookUrl
        // 对标关关 NovelSearchUrl: 单本模式只知书名(bookUrl 空)时, 用规则 search 段搜源站发现书籍URL
        // bookUrl 字段兼容书名输入 —— 无 http 前缀即视为书名发起搜索
        const looksLikeName = !!singleUrl && !/^https?:\/\//i.test(singleUrl)
        if ((!singleUrl || looksLikeName) && cfg.rule.search?.enabled && cfg.rule.search.urlTemplate) {
          const keyword = (singleUrl || '').trim()
          if (keyword) {
            const searchUrl = cfg.rule.search.urlTemplate.replace('{keyword}', encodeURIComponent(keyword))
            await this.log(taskId, 'info', `单本模式按书名搜索源站: ${keyword} → ${searchUrl.slice(0, 120)}`)
            try {
              const sres = await fetchPage(searchUrl, buildFetch(cfg.rule, cfg.fetchOverride, taskId))
              if (!sres.blocked && sres.html) {
                const parsedSearch = parseList(sres.html, searchUrl, {
                  enabled: true,
                  fields: { url: cfg.rule.search.resultUrl, ...(cfg.rule.search.resultTitle ? { title: cfg.rule.search.resultTitle } : {}) },
                } as any, ['url'])
                const hits = parsedSearch.items.map((it) => ({ url: it.fields.url || '', title: it.fields.title || '' })).filter((it) => it.url)
                if (hits.length > 0) {
                  // 有 resultTitle 时按书名精确匹配首选, 否则取首条
                  const exact = hits.find((it) => it.title && it.title.trim() === keyword)
                  singleUrl = absolutize((exact ?? hits[0]).url, searchUrl)
                  await this.log(taskId, 'success', `搜索命中 ${hits.length} 条, 选中: ${(exact ?? hits[0]).title || singleUrl}`)
                }
              }
            } catch (e: any) {
              await this.log(taskId, 'warn', `书名搜索失败: ${String(e?.message || e).slice(0, 100)}; 回退 bookUrl 原值`)
            }
          }
        }
        bookQueue = [singleUrl]
        progress.discovered = 1
        await this.log(taskId, 'info', `单本模式: ${singleUrl}`)
      } else {
        progress.phase = 'discovery'
        progress.phaseNote = '正在解析列表页…'
        await this.saveProgress(taskId, progress, stats)
        const listRule = cfg.rule.list
        const urls: string[] = []
        for (let p = cfg.task.listStart; p <= cfg.task.listEnd; p++) {
          if (rt.stopped || isStale()) break
          while (rt.paused && !rt.stopped && !isStale()) await sleep(600)
          if (rt.stopped || isStale()) break
          // {page}=页号原值; {offset:N}=第p页的列表偏移量(p-1)*N(cc-c: 番茄聚合API
          // searchUrl 用 offset=(page-1)*10 分页, {page} 无法表达算术偏移)
          const url = (listRule.urlTemplate || '')
            .replace(/\{offset:(\d+)\}/g, (_, n: string) => String((p - 1) * Math.max(1, parseInt(n, 10) || 1)))
            .replace('{page}', String(p))
          if (!url) continue
          try {
            // zz-b: 当页间隔取值同时作为同 host 准入最小间隔(逐页重新随机, 取值时机在请求前);
            // 列表页之间的既有 sleepGap(cfg.interval()) 保持每页独立随机, 节奏语义不变
            const pageGapMs = cfg.interval()
            const res = await this.gateFetch(taskId, url, buildFetch(cfg.rule, cfg.fetchOverride, taskId), { minGapMs: pageGapMs })
            await this.log(taskId, 'info', `列表页 P${p}: ${url} (引擎:${res.engine})`)
            // 修复: 真实站点规则(101kks/uukanshu/23qb/ixdzs8/5165)的列表书籍链接字段均命名
            // bookUrl 而非 url —— 原 ['url'] 单字段取法使列表页整库采集模式对全部真实规则
            // 静默失效(发现 0 本书)。双字段都做 absolutize, 取值时 url 优先 bookUrl 兜底
            const parsed = parseList(res.html, url, listRule, ['url', 'bookUrl'])
            const pageUrls = parsed.items.map((i) => i.fields.url || i.fields.bookUrl).filter(Boolean)
            urls.push(...pageUrls)
            for (const it of parsed.items) {
              const u = it.fields.url || it.fields.bookUrl
              if (!u || listFields.has(u)) continue
              if (it.fields.name || it.fields.author || it.fields.intro || it.fields.category) {
                listFields.set(u, { name: it.fields.name, author: it.fields.author, intro: it.fields.intro, category: it.fields.category })
              }
            }
            progress.discovered = urls.length
            await this.saveProgress(taskId, progress, stats)
            await this.log(taskId, 'success', `列表页 P${p} 发现 ${pageUrls.length} 本书籍 (累计${urls.length})`)
          } catch (e: any) {
            stats.errors++
            await this.log(taskId, 'error', `列表页 P${p} 抓取失败: ${e?.message}`)
          }
          await sleepGap(cfg.interval(), rt, myEpoch)
        }
        // 书籍序号范围
        let sliced = urls
        if (cfg.task.bookStart > 0 || cfg.task.bookEnd > 0) {
          const s = Math.max(0, cfg.task.bookStart - 1)
          const e = cfg.task.bookEnd > 0 ? cfg.task.bookEnd : urls.length
          sliced = urls.slice(s, e)
        }
        bookQueue = Array.from(new Set(sliced))
        await this.log(taskId, 'success', `范围发现完成: 共 ${bookQueue.length} 本书待采集`)
      }

      progress.booksTotal = bookQueue.length
      // jj-d: 书籍完成计数按轮归零 —— 修前跨轮累计(上一轮已完成的书计入本轮起点,
      // 重复运行的任务 booksDone 只增不减), TaskMonitor 计数标签会出现"书籍 2/1"
      // (Dashboard 进度条有钳制掩盖, 计数标签仍露馅); 每轮都从 bookQueue[0] 重跑, 归零才是真语义
      progress.booksDone = 0
      progress.phase = 'book'
      await this.saveProgress(taskId, progress, stats)

      // ---------- 逐本采集 ----------
      for (let bi = 0; bi < bookQueue.length; bi++) {
        const bookUrl = bookQueue[bi]
        if (rt.stopped || isStale()) break
        while (rt.paused && !rt.stopped && !isStale()) await sleep(600)
        if (rt.stopped || isStale()) break

        // 每本书重新读配置(支持在线调整)
        cfg = await this.loadConfig(taskId)
        if (!cfg) break
        const rule = cfg.rule

        try {
          progress.currentBook = bookUrl
          progress.phaseNote = `采集书籍 (${bi + 1}/${bookQueue.length})`
          await this.saveProgress(taskId, progress, stats)

          const bookResult = await this.crawlOneBook(
            taskId, bookUrl, rule, cfg.fetchOverride, cfg.task, rt, myEpoch, progress, stats, cfg.threads, cfg.interval, listFields.get(bookUrl)
          )
          if (bookResult === 'paused-return') {
            // 暂停由外层循环处理
          } else if (bookResult === 'blocked' || bookResult === 'empty-toc' || bookResult === 'skipped') {
            // 跳过的书也计入已完成, 防 booksDone/booksTotal 进度条永远到不了头
            progress.booksDone++
          }
        } catch (e: any) {
          if (isStale()) {
            // jj-d: 本轮已被新一轮 start 取代(epoch 漂移) —— 进度/计数权归新循环, 旧循环
            // 在此只吞异常; 修前旧循环在途抓取抛错仍 saveProgress, 新一轮刚写入的进度被旧对象回滚
          } else if (e?.isCircuitBreak) {
            // tt-c: 熔断错误上抛到任务级 —— 多书任务同样立即终止(同站其余书籍必然同样失败,
            // 逐书硬敲无意义), 由外层 catch 统一转 error 终态 + autoRefresh 重排自愈
            throw e
          } else if (e?.isFetchTimeout) {
            // ee-d: 书籍页级 fetch 超时 —— 计失败+可见日志(与列表页路径口径一致),
            // 书籍保持未完成态, 稍后增量重试可恢复
            stats.errors++
            await this.log(taskId, 'error', `书籍抓取超时(源站在 timeout 内未响应, 书籍保持未完成): ${bookUrl.slice(0, 120)}`)
            await this.saveProgress(taskId, progress, stats)
          } else if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') {
            // 修复(x-a): stop/换代(abortAll)造成的在途中止不再计入失败 —— 原先点一次停止
            // 批量刷"书籍采集失败:抓取已中止(signal)"错误日志+errors 虚高; 中止语义由
            // 任务状态机接管, 章节保持 fetched=false 语义不变, 下次增量照常优先重采
            await this.saveProgress(taskId, progress, stats)
          } else if (e?.name === 'HostGateTimeout') {
            // bb-d: 同站闸门槽满等待超时(hostGate 限流保护, 非源站故障) — 与中止同口径
            // 不计 errors, 书籍保持未完成态, 稍后增量重试可恢复
            await this.log(taskId, 'warn', `书籍采集等待同站并发闸门超时(host:${hostGateKeyOf(bookUrl) || '未知'}, 该站在飞已达上限): ${bookUrl}; 书籍保持未完成, 稍后增量重试可恢复`)
            await this.saveProgress(taskId, progress, stats)
          } else {
            stats.errors++
            await this.log(taskId, 'error', `书籍采集失败 ${bookUrl}: ${e?.message}`)
            await this.saveProgress(taskId, progress, stats)
          }
        }
        await sleepGap(cfg.interval(), rt, myEpoch)
      }

      // ---------- 结束 ----------
      if (isStale()) {
        // ee-d ⑤: 本轮已被新一轮 start 取代(epoch 漂移) —— 任务终态权(完成日志/状态/进度)
        // 全归新循环; 修前 rt.stopped 已被新一轮重置为 false, 旧循环在此误写"任务完成"+done
        // (运行中任务被旧循环误标完成的实证见 verify-ee-d-epoch.ts)
      } else if (rt.stopped) {
        progress.phaseNote = '已停止'
        await this.saveProgress(taskId, progress, stats)
      } else {
        progress.phase = 'done'
        progress.phaseNote = '任务完成'
        const imgNote = stats.imagesSaved ? ` | 正文图${stats.imagesSaved}` : ''
        await this.log(taskId, 'success', `✅ 任务完成: 新书${stats.booksCreated} 更新${stats.booksUpdated} | 新章节${stats.chaptersCreated} 更新${stats.chaptersUpdated} | 封面${stats.coversSaved}${imgNote} | 下拉词${stats.suggestWords} | 错误${stats.errors}`)
        // zz-d 修复(终态覆写竞态): 完成日志与 done 状态写之间存在 await(saveProgress/log),
        // 期间用户 stop(写 status stopped+cancelAutoRefresh)或新一轮 start(epoch++)落地的
        // 话, 原实现仍无条件写 done 并按旧配置重排 autoRefresh —— 用户的"停止"被完成态
        // 覆盖 + 已取消的定时刷新复活。落笔前重查三个让位条件(与上方分支判定同口径)
        if (!rt.paused && !rt.stopped && !isStale()) {
          await db.task.update({ where: { id: taskId }, data: { status: 'done' } }).catch((e: any) => {
            // zz-d: 收尾途中任务被删除的 P2025 不再炸成"任务崩溃"(与 dd-b saveProgress
            // 同窗口同口径); 其余真 DB 故障继续上抛走崩溃路径落 error 终态
            if (e?.code !== 'P2025') throw e
          })
          // jj-e: autoRefresh 开启 → 排定下一次自动采集(实时更新)
          // Task 18-A: 透传 cfg.task.fetchConfig 以消费 off-peak 配置
          if (cfg?.task.autoRefresh) {
            this.scheduleAutoRefresh(taskId, cfg.task.refreshIntervalMin, cfg.task.name, cfg.task.fetchConfig)
          }
        }
        await this.saveProgress(taskId, progress, stats)
      }
    } catch (e: any) {
      // ee-d ⑤: 旧循环崩溃同样不得误标新一轮运行中的任务(与结束块同权)
      if (!isStale()) {
        await this.log(taskId, 'error', `任务崩溃: ${e?.message || e}`)
        await db.task.update({ where: { id: taskId }, data: { status: 'error' } }).catch(() => {})
        // jj-e: autoRefresh 任务崩溃同样自动重试(实时更新的鲁棒性; 触发时会复核终态)
        // Task 18-A: 透传 cfg.task.fetchConfig 以消费 off-peak 配置
        try {
          if (cfg?.task.autoRefresh) this.scheduleAutoRefresh(taskId, cfg.task.refreshIntervalMin, cfg.task.name, cfg.task.fetchConfig)
        } catch { /* cfg 可能未加载 */ }
      }
    } finally {
      const r = this.runtimes.get(taskId)
      // 仅当仍是本轮运行时才清 running: 停止后立刻重启的场景下, 旧循环收尾不能抹掉新一轮的 running 标志
      if (r && r.epoch === myEpoch) r.running = false
    }
  }

  // ================== hostGate 同站闸门抓取 ==================
  /**
   * 过闸抓取: fetchPage 前对目标 host 执行 acquireHostGate(槽满等待, 上限30s),
   * 结束后 releaseHostGate —— try/finally 成对, 任务中止(AbortError)路径同样释放不泄漏槽位。
   * 抓取抛错/返回挑战页(且非合法 JSON 体, 与 bqg713 纯API站放行口径一致)计为该 host
   * 连续失败, 喂给降额机制; 命中降额时写 taskLog 观测日志。
   * 多任务并行时同 host 共享同一闸门(globalThis 单例账本)。
   * zz-b: 增 opts.minGapMs 透传 —— 同 host 相邻准入最小间隔(速率维), 与并发 limit
   * 双维独立生效; ab-b 收口: 指向采集目标站本身的全部调用点(列表/书籍/目录/翻页/章节批次)
   * 统一传当次随机 interval(逐次取值, 在线调参立即生效), 不再有"未传=0 瞬时解除节流"的缺口。
   * 429 感知: 响应体(blocked 壳页)含 429/rate limit/Too Many Requests 特征, 或抛错带
   * status===429(HTTP/auto 引擎以错误形态上抛 4xx)时, 走 reportHostRateLimited 限流冷却,
   * 不喂连败降额链; 403/验证码等其余特征维持降额链不变。冷却生效写 taskLog info 观测日志。
   * ab-b: 抛错路径透传 e.retryAfterMs —— fetcher 已在 HTTP 抛错对象上保留 Retry-After 头
   * 毫秒值(整数秒/HTTP 日期双形态解析), 服务端给多少歇多久; 头缺失/非法(以及返回路径的
   * blocked 壳页——体内容无头信息可抢救)仍 undefined → 30s 兜底。上限钳 120s 在 hostgate 侧。
   * 注(设计如此): 封面(fetchBinary 直连封面 CDN)与下拉词(fetchSuggestKeywords 外部搜索引擎)
   * 不指向采集目标站本身, 不经本闸门、无 minGapMs 语义。
   * 注: parser 内部翻页(toc/content pagination)经 FetchConfig.pageFetch 注入本函数
   * (bb-d), 翻页请求与章节抓取同享同一闸门账本; 仅 rules/test 测试路由保持直连。
   */
  private async gateFetch(taskId: string, url: string, cfg: Partial<FetchConfig>, opts?: { minGapMs?: number }): Promise<FetchResult> {
    // mm-b: 浏览器类桥模式(stealthy/playwright)自动钳制 hostGateLimit 至桥内信号量 3 ——
    // 桥内排队不提速只白占槽位; static/native 原值透传(详见 fetcher.effectiveHostGateLimit)
    const ticket = await acquireHostGate(url, { limit: effectiveHostGateLimit(cfg), minGapMs: opts?.minGapMs })
    try {
      const res = await fetchPage(url, cfg)
      if (res.blocked && parseJsonBody(res.html) === undefined) {
        // zz-b: 429 特征壳页 → 限流冷却而非连败降额(降额链只对 403/验证码等真拦截特征);
        // ab-b: 壳页路径无响应头可抢救, 维持缺省 → 30s 兜底(精确 Retry-After 走下方抛错路径)
        // P1 反反爬(26-C #5): 若 FetchResult 在未来扩展携带 retryAfterMs(由 fetcher 在 429
        // 壳页路径解析响应头挂入), 此处即消费; 当前 fetcher.ts 未挂该字段则 (res as any)
        // .retryAfterMs 为 undefined, reportHostRateLimited 走 30s 兜底, 零回归。
        if (RATE_LIMIT_HINT_RE.test(res.html)) {
          if (reportHostRateLimited(url, (res as any).retryAfterMs)) {
            const s = hostGateSnapshot(url)
            const secs = s ? Math.max(1, Math.round((s.rateLimitedUntil - Date.now()) / 1000)) : 30
            await this.log(taskId, 'info', `同站限流冷却 ${secs}s (${hostGateKeyOf(url)})，恢复后自动续采`)
          }
        } else {
          const ev = reportHostFailure(url)
          if (ev) await this.log(taskId, 'info', `同站连续失败${ev.failStreak}次, 并发上限降至${ev.newLimit} (${ev.host})`)
        }
      } else {
        reportHostSuccess(url)
      }
      return res
    } catch (e: any) {
      // ee-d: fetch 超时(isFetchTimeout 标记)虽名为 AbortError 但属源站行为(慢站)——必须嗂连败,
      // 否则慢站对 hostGate 降额链完全不可见(修前实证: 6 章节超时降额触发 0 次);
      // 停止/换代在途中止(无标记 AbortError)保持 x-a 豁免不计连续失败
      if (e?.isFetchTimeout || (e?.name !== 'AbortError' && e?.code !== 'ABORT_ERR')) {
        // zz-b: HTTP 429 以抛错形态抵达(fetchHttp/curl/auto 升级链均保留 err.status)——
        // 同样走限流冷却而非降额链, 防止限流站点被误降并发后照旧硬敲。
        // ab-b: 透传 fetcher 抛错对象抢救出的 Retry-After 毫秒值(无值/非法 → undefined → 30s 兜底)
        if (e?.status === 429) {
          if (reportHostRateLimited(url, e?.retryAfterMs)) {
            const s = hostGateSnapshot(url)
            const secs = s ? Math.max(1, Math.round((s.rateLimitedUntil - Date.now()) / 1000)) : 30
            await this.log(taskId, 'info', `同站限流冷却 ${secs}s (${hostGateKeyOf(url)})，恢复后自动续采`)
          }
        } else {
          const ev = reportHostFailure(url)
          if (ev) await this.log(taskId, 'info', `同站连续失败${ev.failStreak}次, 并发上限降至${ev.newLimit} (${ev.host})`)
        }
      }
      throw e
    } finally {
      releaseHostGate(ticket)
    }
  }

  // ================== 单本书采集 ==================
  private async crawlOneBook(
    taskId: string,
    bookUrl: string,
    rule: RuleConfig,
    fetchOverride: Partial<FetchConfig>,
    taskCfg: { id: string; ruleId: string; recrawlMode: string; storageMode: string; smartCategory: boolean; smartComplete: boolean; autoSuggest: boolean },
    rt: TaskRuntime,
    myEpoch: number,
    progress: TaskProgress,
    stats: TaskStats,
    nextThreads: () => number,
    nextInterval: () => number,
    listFields?: { name?: string; author?: string; intro?: string; category?: string }
  ): Promise<string> {
    // jj-d: myEpoch 改由调用方(executeTask)传入 —— 修前在此重新捕获 rt.epoch, stop→start
    // 恰落在 executeTask 捕获点与本函数调用点之间的 await 窗口(loadConfig/saveProgress,
    // 数毫秒)时, 旧循环会绑定【新一轮】epoch 而永不检出漂移, 双循环并发采集同一任务,
    // 且旧循环结束块 isStale()=false 可误写 done 终态; 传入绑定从根上关闭该窗口
    const waitIfPaused = async () => {
      // epoch 漂移: 本轮已被新一轮 start 取代, 立即退出暂停等待(防旧循环复活)
      while (rt.paused && !rt.stopped && rt.epoch === myEpoch) await sleep(600)
    }

    // ---------- 1. 书籍信息页 ----------
    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'
    // ab-b: 书籍页同为采集目标站请求, 同款传当次随机 interval 作同 host 准入最小间隔
    // (逐次重新取值, 在线调参语义与章节批次/列表页一致; 关闭 zz-b 遗留"不传=0 瞬时解除节流"缺口)
    const bookRes = await this.gateFetch(taskId, bookUrl, { ...buildFetch(rule, fetchOverride, taskId) }, { minGapMs: nextInterval() })
    // 纯JSON API站适配: fetcher 的"极短内容判拦"是 HTML 挑战壳启发式, 会把百来字节的
    // 书籍API JSON(bqg713 /api/book ≈150字符)误判为 blocked —— 响应体是合法JSON时
    // 必然是API数据而非挑战页(挑战页永远是HTML), JSON有效即放行
    const bookBlocked = bookRes.blocked && parseJsonBody(bookRes.html) === undefined
    // 被拦(验证码/挑战壳)的 HTML 解析出来全是垃圾, 直接跳过本书(计入错误, 下次重试), 避免入库脏书
    if (bookBlocked) {
      stats.errors++
      await this.log(taskId, 'error', `书籍页疑似被拦截(验证码/JS挑战), 跳过本书: ${bookUrl}`)
      return 'blocked'
    }
    await this.log(taskId, 'info', `书籍页: ${bookUrl} (引擎:${bookRes.engine}, ${bookRes.html.length}字节)`)
    const parsed = parseBook(bookRes.html, bookUrl, rule.book)
    // 数据清洗范围: 所有采集获取到的数据 —— rule.clean.adPatterns 透传至全部文本字段
    // (书名/作者/分类/简介/章节标题/最新章节), 与章节正文(cleanContentHtml)同口径, 不止
    // 正文走广告正则。listFields(列表页预提字段)同样透传, detail 端点空数据兜底链零回归
    const adPats = rule.clean?.adPatterns
    // ll-c2: 字段兑底链 detail解析 → 列表页字段(detail端点空数据时不丢书名) → URL片段 → 未知
    const bookName = cleanTextField(parsed.name, 120, adPats) || cleanTextField(listFields?.name, 120, adPats)
      || new URL(bookUrl).pathname.slice(1, 30) || '未知书名'
    const intro = cleanIntro(parsed.intro, 2000, adPats) || cleanIntro(listFields?.intro || '', 2000, adPats)
    const author = cleanTextField(parsed.author, 60, adPats) || cleanTextField(listFields?.author, 60, adPats) || '佚名'

    // 书级过滤(对标关关 FilterNovel + FilterFinish): 命中即跳过整本书(不计错误, 计 skipped)
    const filterNames: string[] = (rule.clean as any)?.filterNovelNames || []
    if (filterNames.length > 0 && filterNames.some((f) => f && bookName.includes(f))) {
      await this.log(taskId, 'info', `书级过滤(FilterNovel): 《${bookName}》命中过滤词, 跳过`)
      return 'skipped'
    }
    const filterFinished: boolean = (rule.clean as any)?.filterFinished || false
    if (filterFinished) {
      const st = String(parsed.status || '')
      const isCompleted = st.toLowerCase().includes('complet') || st.includes('完本') || st.includes('完结') || st.includes('已完成')
      if (isCompleted) {
        await this.log(taskId, 'info', `书级过滤(FilterFinish): 《${bookName}》已完结(${st.slice(0, 20)}), 跳过`)
        return 'skipped'
      }
    }

    // 智能分类
    let categoryName: string | null = cleanTextField(parsed.category, 30, adPats) || cleanTextField(listFields?.category, 30, adPats) || null
    if (taskCfg.smartCategory) {
      const sm = await smartCategory(bookName, intro, categoryName || undefined)
      if (sm.category) {
        categoryName = sm.category
        await this.log(taskId, 'info', `智能分类[${sm.method}]: ${bookName} → ${sm.category}`)
      }
    }
    let categoryId: string | null = null
    if (categoryName) {
      const cat = await db.category.upsert({
        where: { name: categoryName },
        create: { name: categoryName },
        update: {},
      })
      categoryId = cat.id
    }

    // 智能完结(先存unknown, 目录采完后最终判定)
    let detectedStatus: 'completed' | 'ongoing' | 'unknown' = 'unknown'
    if (taskCfg.smartComplete) {
      const det = smartCompleteDetect({ statusField: parsed.status, intro, bookName, latestChapterTitle: parsed.latestChapter })
      detectedStatus = det.status
      await this.log(taskId, 'info', `智能完结初判: ${det.status}(${det.reason})`)
    }

    // ---------- 2. 建库/更新书籍 (先入库, 封面后台下载) ----------
    // 61: 封面下载改为 fire-and-forget —— 原实现 await 封面下载完成后才建库/进 TOC/采章节,
    // 封面 CDN 慢(1-3s/本)时多本任务的关键路径被串行阻塞; 封面非关键数据(书名/目录/正文
    // 不依赖它), 改为先入库(cover 留空/清空), 后台异步下载完成后回填 book.cover。
    // ab-b 注(设计如此, 保留): 封面 fetchBinary 直连外部 CDN(封面常不在目标站域), 不经
    // gateFetch 同站闸门、不传 minGapMs; 透传 proxyUrl 与采集主链路出口 IP 一致(反 IP 关联指纹)
    const existing = await db.book.findFirst({ where: { OR: [{ sourceUrl: bookUrl }, { name: bookName, author }] } })
    let bookId: string
    const bookData = {
      name: bookName,
      author,
      categoryId,
      intro,
      status: detectedStatus,
      sourceUrl: bookUrl,
      sourceRuleId: taskCfg.ruleId,
      storageMode: taskCfg.storageMode,
      collectedAt: new Date(),
    }
    if (existing) {
      if (taskCfg.recrawlMode === 'full') {
        // 完全覆盖: 删除旧章节(及txt文件), 重置封面(后台下载完成后回填新封面)
        await db.chapter.deleteMany({ where: { bookId: existing.id } })
        if (existing.storageMode === 'txt') await deleteBookTxt(existing.id)
        await db.book.update({ where: { id: existing.id }, data: { ...bookData, cover: '', wordCount: 0, latestChapter: '' } })
        await this.log(taskId, 'warn', `完全覆盖重采集: 清除《${existing.name}》旧数据`)
      } else {
        const upd: { name: string; author: string; categoryId: string | null; intro: string; status?: 'completed' | 'ongoing' | 'unknown'; sourceUrl: string; sourceRuleId: string; storageMode: string; collectedAt: Date } = { ...bookData }
        if (detectedStatus !== 'unknown') {
          upd.status = detectedStatus
        } else {
          // zz-d 修复(完结状态静默回退): bookData 展开已携带 status: detectedStatus
          // ('unknown'), 原条件只在"检测成功"时覆写, 检测无结论时 unknown 照样落库 ——
          // 增量刷新把既有 completed/ongoing 书籍状态重置为 unknown(smartComplete 关闭时
          // 每次增量必现; 开启时初判+终判均无结论的书同样中招)。无结论时不写 status 字段,
          // 保留库中原值(完全覆盖路径不动: 全量重建本就重置一切, 且目录采完后终判仍可回填)
          delete upd.status
        }
        // 61: 封面 fire-and-forget —— 增量路径不在此处写 cover 字段(保留库中原值),
        // 后台下载成功后单独 update cover; 下载失败时保留原封面(优于原实现下载失败清空)
        await db.book.update({ where: { id: existing.id }, data: upd })
      }
      stats.booksUpdated++
      bookId = existing.id
      await this.log(taskId, 'info', `更新书籍: 《${bookName}》(${bookUrl})`)
    } else {
      const nb = await db.book.create({ data: { ...bookData, cover: '' } })
      stats.booksCreated++
      bookId = nb.id
      await this.log(taskId, 'success', `新建书籍: 《${bookName}》`)
    }

    // 61: 封面后台下载(fire-and-forget) —— 不阻塞 TOC/章节采集关键路径。
    // 下载 + 转 webp + 回填 book.cover 全部异步; 失败静默(cover 非关键, 下载失败保留原封面/空封面)。
    // 不经 gateFetch(封面 CDN 非目标站域), 透传 proxyUrl 与采集主链路出口 IP 一致
    if (parsed.cover) {
      this.downloadCoverInBackground(taskId, bookId, parsed.cover, rule, fetchOverride, stats, rt, myEpoch).catch(() => {})
    }

    // ---------- 4. 目录页(预留分页 + 乱序重排 + 去重) ----------
    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'
    const fetchCfgBase = buildFetch(rule, fetchOverride, taskId)
    // ff-b②: Referer 链伪造(规则 fetch.refererChain=true 时生效) —— 目录/章节请求携带
    // 书籍页 URL 作 Referer(真实"上一级页面"同链路语义, 很多站校验 Referer 同域/同链路);
    // 未启用时不注入字段, 行为与原先完全一致(零回归)
    const fetchCfg: Partial<FetchConfig> = fetchCfgBase.refererChain
      ? { ...fetchCfgBase, refererUrl: bookUrl }
      : fetchCfgBase

    // 翻页请求过闸注入(bb-d): parseToc/parseContent 内部翻页"下一页"抓取原直连 fetchPage
    // (aa-f 已知边界), 现经 FetchConfig.pageFetch 回调接入同款 acquire/release 闸门语义,
    // 与章节抓取/多任务并行同 host 共享同一账本; rules/test 测试路由不注入保持直连语义。
    // ll-c: Referer 链翻页 —— parser 翻页第2页起回传上一页 URL, 启用 refererChain 时
    // Referer 从"恒书籍页"升级为"翻页链逐页回溯"(真实浏览器翻页导航语义, 第1页仍书籍页);
    // 未启用链时 prevUrl 被忽略(fetchCfg 无 refererUrl), 行为零变化
    // ab-b: 翻页请求同为采集目标站请求, 同款传当次随机 interval 作 minGapMs(逐次取值)
    const pageFetchGated = (u: string, prevUrl?: string) =>
      this.gateFetch(
        taskId, u,
        fetchCfgBase.refererChain && prevUrl ? { ...fetchCfg, refererUrl: prevUrl } : fetchCfg,
        { minGapMs: nextInterval() }
      )
    const tocFetchCfg: Partial<FetchConfig> = { ...fetchCfg, pageFetch: pageFetchGated }
    const contentFetchCfg: Partial<FetchConfig> = { ...fetchCfg, pageFetch: pageFetchGated }

    /** 解析目录页HTML: tocLink规则 → 书籍页本身 → 目录链接自动嗅探兜底
     *  37-A: 返回结构增 tocUrl —— 章节请求的 Referer 应是【目录页 URL】(真实浏览器从
     *  目录页点击章节链接, Referer=目录页), 不是书籍页 URL; tocLink 规则下目录页 URL !=
     *  bookUrl 时尤其明显(refererChain=true 时章节 Referer 修前固定 bookUrl 是指纹矛盾) */
    const extractToc = async (html: string, baseUrl: string): Promise<{ items: TocItem[]; pages: number; tocUrl: string }> => {
      // 1) 规则显式配置了 tocLink: 从书籍页提取目录页地址
      if (rule.toc.tocLink?.expression) {
        try {
          // const 模板 tocLink 需要 {q.*}/{字段} 占位符取值表(如 bqg713: /api/booklist?id={q.id})
          const { extractField, urlVars } = await import('./parser')
          const ch = await import('cheerio')
          const $ = ch.load(html)
          const link = extractField(html, $, null, null, rule.toc.tocLink, { vars: urlVars(baseUrl) })
          const abs = absolutize(link, baseUrl)
          if (abs && /^https?:\/\//.test(abs) && abs !== baseUrl) {
            // 瞬态韧性: 目录页抓取失败(限流/瞬时 403)退避后重试一次
            let page: Awaited<ReturnType<typeof fetchPage>>
            try {
              page = await this.gateFetch(taskId, abs, fetchCfg, { minGapMs: nextInterval() }) // ab-b
            } catch (firstErr) {
              // P1 反反爬(26-C #4): 固定 800ms 无抖动 → 多任务并发同时重试形成 thundering
              // herd。源站 429 时 800ms 远短于 Retry-After, 重试必再 429。改 800-1200ms
              // 随机抖动, 错开并发任务的重试节奏, 同站 head-of-line 阻塞缓解。
              await new Promise((r) => setTimeout(r, 800 + Math.random() * 400))
              // 二次仍失败则向上抛, 走书籍页回退; ab-b: 重试同样逐次取随机 interval 作 minGapMs
              page = await this.gateFetch(taskId, abs, fetchCfg, { minGapMs: nextInterval() })
            }
            await this.log(taskId, 'info', `目录页(tocLink): ${abs} (${page.html.length}字节)`)
            const r1 = await parseToc(abs, page.html, rule.toc, tocFetchCfg)
            if (r1.items.length) return { items: r1.items, pages: r1.pages, tocUrl: abs }
          }
        } catch (e: any) {
          await this.log(taskId, 'warn', `tocLink 解析失败: ${e?.message?.slice(0, 80)}`)
        }
      }
      // 2) 书籍页即目录页
      const r2 = await parseToc(baseUrl, html, rule.toc, tocFetchCfg, async (page, found) => {
        if (page % 5 === 0) await this.log(taskId, 'info', `目录解析中… 第${page}页 已发现${found}章`)
      })
      if (r2.items.length) return { items: r2.items, pages: r2.pages, tocUrl: baseUrl }
      // 3) 兜底: 自动嗅探"目录"链接
      try {
        const ch = await import('cheerio')
        const $ = ch.load(html)
        let guess = ''
        $('a').each((_, el) => {
          if (guess) return
          const t = ($(el).text() || '').trim()
          if (/^(查看目录|章节目录|最新章节列表|章节列表|点击查看目录|全文目录|目录)$/.test(t)) {
            guess = $(el).attr('href') || ''
          }
        })
        const abs = absolutize(guess, baseUrl)
        if (abs && /^https?:\/\//.test(abs) && abs !== baseUrl) {
          const page = await this.gateFetch(taskId, abs, fetchCfg, { minGapMs: nextInterval() }) // ab-b
          await this.log(taskId, 'info', `目录链接自动嗅探: ${abs}`)
          const r3 = await parseToc(abs, page.html, rule.toc, tocFetchCfg)
          return { items: r3.items, pages: r3.pages, tocUrl: abs }
        }
      } catch (e: any) {
        await this.log(taskId, 'warn', `目录嗅探失败: ${e?.message?.slice(0, 80)}`)
      }
      return { items: r2.items, pages: r2.pages, tocUrl: baseUrl }
    }

    const tocRes = await extractToc(bookRes.html, bookUrl)
    let tocItems = reorderToc(tocRes.items)
    await this.log(taskId, 'success', `目录解析完成: ${tocItems.length} 章(含翻页${tocRes.pages}页, 乱序重排+去重后)`)

    // 检查点: extractToc 内含多次 fetchPage(tocLink/翻页, 可达数十秒), 暂停/停止/新轮启动要及时生效
    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'

    // 反反爬增强: HTTP 引擎拿到的书籍页对 AJAX 目录站(ixdzs/101kks 系)只含部分章节甚至为空,
    // 且页面本身不触发拦截特征 → auto 链路不会自动切浏览器; browser 引擎规则也可能因瞬时
    // 限流拿到"渲染成功但 AJAX 目录未注入"的页面。目录为空/异常少时强制重取书籍页再走一遍
    // tocLink→本页→嗅探 流程(只重试一次, 防慢站拖垮任务)
    const httpTocCount = tocItems.length
    if (httpTocCount < 5 && (await checkBrowser())) {
      await this.log(taskId, 'warn', `目录仅${httpTocCount}章(疑似AJAX异步加载/瞬时拦截), 浏览器渲染重取书籍页…`)
      try {
        // ab-b: 浏览器重取书籍页同款传当次随机 interval 作 minGapMs(语义同书籍页首取)
        const bPage = await this.gateFetch(taskId, bookUrl, { ...fetchCfg, engine: 'browser', waitMs: Math.max(fetchCfg.waitMs || 0, 2500) }, { minGapMs: nextInterval() })
        const bToc = await extractToc(bPage.html, bookUrl)
        if (bToc.items.length > httpTocCount) {
          tocItems = reorderToc(bToc.items)
          // 37-A: 浏览器重取采纳后同步更新 tocUrl(章节 Referer 跟随采纳的目录页 URL)
          tocRes.tocUrl = bToc.tocUrl
          await this.log(taskId, 'success', `浏览器渲染目录解析完成: ${tocItems.length} 章(此前仅${httpTocCount}章)`)
        }
      } catch (e: any) {
        await this.log(taskId, 'warn', `浏览器目录重取失败: ${e?.message?.slice(0, 100)}`)
      }
    }
    // 检查点: 浏览器重取同为长操作(渲染+稳定采样可达 40s+), 采纳结果/入库前再查一次
    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'

    // 37-A: Referer 链修正(refererChain=true 时章节请求的 Referer 应是【目录页 URL】, 不是书籍页):
    // 真实浏览器从目录页点击章节链接, Referer=目录页 URL; 修前固定 bookUrl 是指纹矛盾(tocLink
    // 规则下 tocUrl != bookUrl 时尤其明显)。tocUrl=bookUrl 时(书籍页即目录页)零变化。
    // 仅在 fetchCfg.refererChain 启用且 tocUrl 与 bookUrl 不同时更新; fetchCfg 在上方为
    // { ...fetchCfgBase, refererUrl: bookUrl }(新对象), 直接 mutate 字段不影响 fetchCfgBase。
    // 此更新发生在所有 TOC 抓取之后(包括浏览器重取), 仅影响章节抓取与章节翻页的 Referer
    if (fetchCfgBase.refererChain && tocRes.tocUrl && tocRes.tocUrl !== bookUrl) {
      fetchCfg.refererUrl = tocRes.tocUrl
    }

    if (tocItems.length === 0) {
      await this.log(taskId, 'error', `《${bookName}》目录为空, 跳过正文采集`)
      return 'empty-toc'
    }

    // 最终完结判定(目录末章)
    if (taskCfg.smartComplete && detectedStatus === 'unknown') {
      const det = smartCompleteDetect({ lastChapterTitle: tocItems[tocItems.length - 1]?.title, latestChapterTitle: parsed.latestChapter, bookName })
      if (det.status !== 'unknown') {
        detectedStatus = det.status
        await db.book.update({ where: { id: bookId }, data: { status: detectedStatus } })
        await this.log(taskId, 'info', `智能完结终判: ${det.status}(${det.reason})`)
      }
    }

    // ---------- 5. 章节入库(增量/全量) + 正文多线程采集 ----------
    const isFull = taskCfg.recrawlMode === 'full'
    // P1 bug(26-C #14): 加 take: 5000 钳制 —— 原无 take 限制, 2 万章书 = 2 万行进内存,
    // 多任务并行采大书时尖峰。5000 覆盖绝大多数书的章节量(<5000 章), 超大书需后续
    // 改流式分块(本场景需全部进 moves/tailMoves 计算, 难分块, take 帽 + 监控更现实)。
    // select 不含 content 字段, 单行开销小, 5000 行内存峰值可控(~1MB)。
    const existChapters = await db.chapter.findMany({
      where: { bookId },
      select: { id: true, url: true, title: true, fetched: true, idx: true, volume: true, contentStatus: true, sourceRuleId: true },
      take: 5000,
    })
    // 57-A: 显式标注 Map 值类型 —— 原 `new Map(arr.map(c => [k, c]))` 推断为 Map<string, {}>,
    // 后续 .get() 返回 {} | undefined, 访问 .idx/.id/.volume 报 TS2339(6 处预存错误)
    const existUrlMap = new Map<string, typeof existChapters[number]>(existChapters.filter((c) => c.url).map((c) => [c.url, c] as const))
    const existTitleMap = new Map<string, typeof existChapters[number]>(existChapters.map((c) => [c.title, c] as const))

    // 修复(高危): 章节表有 @@unique([bookId, idx]) —— 源站中途插入新章时, 新章最终 idx 会与
    // 尚未移位的旧章冲突, 原 create 直接抛错导致整本书采集失败。改为三阶段重排:
    //   A) 冲突旧章挪到唯一负数临时位(不可能与正数目标位冲突)
    //   B) 被挤掉的陈旧章(已不在当前目录中)挪到尾部大序号位
    //   C) 新章按最终 idx 建行(此时正数位已无冲突)
    //   D) 旧章回填最终 idx(目标位一一对应, 无其他占用者)
    const queue: { chId?: string; title: string; url: string; volume: string; idx: number }[] = []
    const creates: { title: string; url: string; volume: string; idx: number }[] = []
    const createUrls = new Set<string>() // 59-A: creates URL 去重(SQLite 不支持 createMany skipDuplicates)
    const moves: { id: string; to: number }[] = []
    const volumeBackfill: { id: string; volume: string }[] = []
    // 章节标题过滤(对标关关 FilterChapter): 命中即整章丢弃(不采/不入库)
    const filterTitles: string[] = (rule.clean as any)?.filterChapterTitles || []
    // 每书最大章节数(对标关关 FindMaxChapterNum): 超出截断不采
    const maxChapters: number = (rule.clean as any)?.maxChapters || 0
    let filteredChapters = 0
    for (let i = 0; i < tocItems.length; i++) {
      // maxChapters 截断(超出部分不采, 保留前 N 章)
      if (maxChapters > 0 && i >= maxChapters) break
      const item = tocItems[i]
      const title = cleanChapterTitle(item.title, bookName, adPats)
      const url = item.url
      // FilterChapter: 标题命中过滤词 → 整章跳过(与 adPatterns 清洗标题不同, 这里直接丢弃)
      if (filterTitles.length > 0 && title) {
        const hit = filterTitles.some((f) => f && title.includes(f))
        if (hit) { filteredChapters++; continue }
      }
      // kk-a: 分卷名随章落库 —— 同样走 cleanTextField + 规则 adPatterns(数据清洗范围:
      // 所有采集获取到的数据, 分卷名亦为采集字段, 可能夹带站点尾巴/广告词)
      const volume = cleanTextField(item.volume, 120, adPats)
      const old = url ? existUrlMap.get(url) : existTitleMap.get(title)
      if (isFull || !old) {
        // 全量: 全部重建 / 增量: 只采不存在的
        const q = { title, url, volume, idx: i + 1 }
        queue.push(q)
        // 59-A: URL 去重(防 tocItems 自身含重复 URL 时 createMany 触发后续 findMany idMap
        // 取回重复行只填首条 → 队列内同 URL 不同 idx 的后一条 update 走错 chId; SQLite 不支持
        // createMany skipDuplicates, 此处显式去重兜底, 同 url 仅入首条)
        if (url && !createUrls.has(url)) {
          creates.push(q)
          createUrls.add(url)
        }
      } else if (old.idx !== i + 1) {
        // 已存在但序号变了: 记录重排计划(阶段A/D 执行)
        moves.push({ id: old.id, to: i + 1 })
        // kk-a: 重排回填时顺带补分卷名(规则新增 volume 提取后, 旧章 volume 为空)
        if (volume && !old.volume) volumeBackfill.push({ id: old.id, volume })
      } else if (volume && !old.volume) {
        // kk-a: 位置不变的已存在章, 同样补空缺分卷名
        volumeBackfill.push({ id: old.id, volume })
      }
    }
    // 阶段A: 冲突旧章 → 负数临时位
    // tt-c 修复: 原固定分配 -(mi+1)(-1,-2,...) 假设负数位全部空闲 —— 但若上一轮重排中途被杀
    // (进程重启/部署), 阶段A→D 之间的临时负位会残留(P2002 撞车 → catch 吞掉 → 该章未挪动,
    // 后续阶段C建行/阶段D回填连锁失败 + 残留章永久卡负位)。改为动态基线: 临时位全部压到
    // 当前全书最小 idx 之下(含残留负位), 与任何存量行(含崩溃残留)严格无交。
    const minExistIdx = existChapters.reduce((mn, c) => Math.min(mn, c.idx), 0)
    const tempBase = minExistIdx - moves.length - 1
    for (let mi = 0; mi < moves.length; mi++) {
      await db.chapter.update({ where: { id: moves[mi].id }, data: { idx: tempBase + mi } }).catch(() => {})
    }
    // 阶段B: 与新行 idx 冲突、但已不在当前目录中的陈旧章 → 挪到尾部(保留可读顺序, 不参与正文采集)
    // 修复(x-a高危): 目标位保留集只含 creates 不含 moves —— 陈旧章(已从目录消失)恰好占住
    // 某个重排目标位时, 阶段D回填撞 @@unique([bookId,idx]) 且被 catch 吞掉, 该章永久卡在
    // -1 负数临时位(目录头挂负序号/章节丢失); 补 for(m of moves) newTargetIdx.add(m.to)
    // 让阶段B把占位陈旧章挪尾腾位
    const movedIds = new Set(moves.map((m) => m.id))
    const newTargetIdx = new Set(creates.map((c) => c.idx))
    for (const m of moves) newTargetIdx.add(m.to)
    const tailMoves = new Map<string, number>()
    let tailIdx = Math.max(tocItems.length, existChapters.reduce((mx, c) => Math.max(mx, c.idx), 0), 0)
    for (const c of existChapters) {
      if (movedIds.has(c.id)) continue
      // tt-c 增强: 负 idx 残留章(历史重排中途被杀遗留)也是非法位(章序必须 ≥1), 一并治愈摎尾,
      // 防止永久卡在负数位(前台排序置顶/导出错位)
      if (newTargetIdx.has(c.idx) || c.idx < 0) {
        tailIdx += 1
        tailMoves.set(c.id, tailIdx)
        await db.chapter.update({ where: { id: c.id }, data: { idx: tailIdx } }).catch(() => {})
      }
    }
    // 阶段C: 新章批量建行(57-A 效率优化) —— 原 for 循环逐章 create, 800 章书 = 800 次
    // DB roundtrip(SQLite 单写串行下显著拖慢启动阶段)。改为 createMany 一次性插入 +
    // findMany 按 url 取回 ID 填充 idMap(createMany 不返回 ID, url 有 @@index([bookId, url])
    // 查回高效)。
    // 59-A 修复(TS2322 + SQLite 语义): Prisma 的 SQLite createMany 类型不含 skipDuplicates
    // 字段(显式标 never), 且 SQLite 运行时也不支持 skipDuplicates。阶段A/B 已保证新章 idx
    // 与现存行无交(临时负位 + 挪尾); 此处 createUrls 去重再兜一层防 tocItems 自身 URL 重复
    // (URL 仅为 @@index 非 @@unique, 重复 URL 不会撞约束但 idMap 只取回首条致后续 update 走错)。
    // 批量失败(真 DB 故障/约束撞车)降级回原逐章 create 兜底, 行为与原实现完全一致。
    const idMap = new Map<string, string>()
    if (creates.length > 0) {
      try {
        await db.chapter.createMany({
          data: creates.map((q) => ({
            bookId, idx: q.idx, title: q.title, url: q.url, volume: q.volume,
            storage: taskCfg.storageMode, fetched: false,
          })),
        })
        stats.chaptersCreated += creates.length
        // 按 url 取回全部新章 ID, 填充 idMap
        const urls = creates.map((q) => q.url).filter(Boolean)
        if (urls.length > 0) {
          const created = await db.chapter.findMany({
            where: { bookId, url: { in: urls } },
            select: { id: true, url: true },
          })
          for (const c of created) {
            if (c.url) idMap.set(c.url, c.id)
          }
        }
      } catch (e: any) {
        // 降级: 逐章 create 兜底(真 DB 故障/Prisma 版本不兼容 createMany 等边缘场景)
        await this.log(taskId, 'warn', `批量建章失败, 降级逐章创建: ${e?.message?.slice(0, 80)}`)
        for (const q of creates) {
          try {
            const created = await db.chapter.create({
              data: { bookId, idx: q.idx, title: q.title, url: q.url, volume: q.volume, storage: taskCfg.storageMode, fetched: false },
            })
            idMap.set(q.url, created.id)
            stats.chaptersCreated++
          } catch (e2: any) {
            stats.errors++
            await this.log(taskId, 'error', `章节记录创建失败 ${q.title}: ${e2?.message?.slice(0, 80)}`)
          }
        }
      }
    }
    // 已存在但未fetched的旧章节也进队列(挪过尾部位的用新序号, 保证txt文件名与DB一致)
    // jj-d: 被"重排"(阶段A/D)的未采章回填后 DB idx=mv.to, 队列仍用快照旧 idx → txt 模式
    // 文件名按旧 idx 落盘(如 00004_xxx.txt)与 DB 最终 idx(5)永久错位; 尾挪章本就取
    // tailMoves, 重排章同样取最终位
    // 内容完整性校验(checktxt): fetched=true 但 contentStatus != ok 的章也进队列重采
    // (empty/truncated/failed 三类, 对标关关 checktxt + 重修机制)
    if (!isFull) {
      const moveFinalIdx = new Map(moves.map((m) => [m.id, m.to]))
      const unfetched = existChapters.filter((c) => !c.fetched || (c.contentStatus && c.contentStatus !== 'ok'))
      for (const c of unfetched) {
        if (c.url && !idMap.has(c.url)) {
          queue.push({ chId: c.id, title: c.title, url: c.url, volume: c.volume || '', idx: tailMoves.get(c.id) ?? moveFinalIdx.get(c.id) ?? c.idx })
          idMap.set(c.url, c.id)
        }
      }
    }
    // 阶段D: 旧章回填最终 idx(序号映射一一对应, 目标位已无其他占用者, 可安全回填)
    for (const mv of moves) {
      await db.chapter.update({ where: { id: mv.id }, data: { idx: mv.to } }).catch(() => {})
    }
    // kk-a: 分卷名回填(只补空缺, 不覆盖已有值; 批量逐条, 失败不影响采集)
    for (const vb of volumeBackfill) {
      await db.chapter.update({ where: { id: vb.id }, data: { volume: vb.volume } }).catch(() => {})
    }

    // bd: 章节队列按 idx 升序排序 —— 原队列构造顺序是 [creates(新章按 idx 1..N) → unfetched
    // 既有章(按 existChapters.findMany 行序, 无 orderBy)]。增量模式下若既有章散落分布(如 idx
    // 5/23/47 三章未采, 同时新章 idx 100/101), 原队列顺序为 [100, 101, 5, 23, 47] —— 章节按
    // 乱序请求, 三处代价:
    //   ① 源站侧: 真实读者从目录页逐章点开是严格升序(idx 1,2,3...), 同 host 连续请求邻章
    //      命中源站缓存(nginx proxy_cache / CDN edge cache)概率高; 乱序请求每章都打到上游
    //      origin, 源站负载与被识别为爬虫的概率都更高
    //   ② 任务日志: "批次 #3 完成 idx 100/101/5/23/47"读起来混乱, 管理员排查"卡在第几章"困难
    //   ③ 进度展示: contentDone 计数正确但实际章节顺序与目录顺序错位, 视觉上像"跳着采"
    // 排序后 [5, 23, 47, 100, 101] —— 严格升序, 与目录页点击顺序一致, 上述三处代价消除。
    // 安全性: queue 条目的 idx 字段已是【最终 idx】(creates 是 i+1, 既有章是 tailMoves/
    // moveFinalIdx/c.idx 三段兜底后的最终位), 排序不破坏任何 idx 语义; batch splice 仍按
    // batchSize 切片, 只是切片内/切片间顺序变升序; 同 idx 唯一(@@unique([bookId, idx]))无并列。
    queue.sort((a, b) => a.idx - b.idx)

    progress.phase = 'content'
    progress.tocTotal = tocItems.length
    progress.contentDone = 0
    progress.contentTotal = queue.length
    progress.currentBook = bookName
    progress.phaseNote = `正文采集: ${bookName} (${queue.length}章待采)`
    await this.saveProgress(taskId, progress, stats)
    await this.log(taskId, 'info', `正文队列: ${queue.length}/${tocItems.length} 章需要采集 (${isFull ? '完全覆盖' : '增量更新'})`)

    // ---------- 内容完整性校验(checktxt)前置定义 ----------
    // ok=合格; empty=正文为空; truncated=字数低于阈值(疑似截断); failed=命中错误特征
    // 定义在内容采集循环之前(const 不提升), 供采集循环 + 写回阶段共用
    const errPattern = (rule.content as any)?.errPattern || ''
    const computeContentStatus = (cleaned: string, plainLen: number): { status: string; length: number } => {
      const length = cleaned.replace(/<[^>]+>/g, '').replace(/&[a-z]+;/gi, '').replace(/\s+/g, '').length
      if (!cleaned || length === 0) return { status: 'empty', length }
      if (errPattern) {
        try {
          const re = new RegExp(errPattern, 'i')
          if (re.test(cleaned)) return { status: 'failed', length }
        } catch { /* 无效正则跳过 */ }
      }
      // 截断阈值: 规则 clean.minChapterTextLength 或默认 0(不检测)
      const minLen = (rule.clean as any)?.minChapterTextLength || 0
      if (minLen > 0 && plainLen < minLen) return { status: 'truncated', length }
      return { status: 'ok', length }
    }

    // ---------- 多线程批次采集 ----------
    let done = 0
    // tt-c: 任务级连续错误熔断 —— 连续真实章节失败(源站超时/抓取异常, 不含无链接/HostGate限流/停止中止)
    // 达阈值即中止本书后续请求: 防止站点改版/被反爬拦截时引擎无休止硬敲(烧站点+烧出口IP),
    // 同时把任务推向 error 终态(autoRefresh 任务会按计划自动重试, 站点恢复后自愈)
    let consecutiveErrs = 0
    // 66: 自适应加速状态 —— successSinceLastSpeedup 累计本档无错章节数, 达 SPEEDUP_SUCCESS_THRESHOLD
    // 升一档(speedupLevel++); 任意章节失败立即 speedupLevel=0 + 计数清零(慢加急退)。
    // 档位以 SPEEDUP_MULTIPLIERS 索引取倍率, 与 61 退避 backoffMultiplier 乘积共同决定 effective interval。
    let successSinceLastSpeedup = 0
    let speedupLevel = 0
    let lastLoggedSpeedupLevel = 0
    // 57-A: 批次计数器 —— 每 5 批打一次批次日志(原每批一条, 800 章@threads=3 = 267 条日志
    // 在 taskLog 表里既是噪音又摊薄 5-A 的 50 条摊销 trim 检查); 线程/间隔变化时立即打一条
    let batchSeq = 0
    let lastLoggedThread = -1
    let lastLoggedInterval = -1
    // bc: 内容哈希去重 — 部分源站对未授权/不存在章节返回相同占位正文(如"本章未开放"),
    // 同一本书多个章节返回字节级完全相同内容(实锤: 番茄/七猫部分章节 VIP 锁返回同一 HTML
    // 壳页)。本书范围内跟踪 cleaned 内容的 FNV-1a 32 位哈希 → 出现次数 Map; 同一哈希出现
    // ≥3 次时视为占位正文, 跳过 DB 写入(章节保持 fetched=false, 下次增量重试; 阈值 3 避免
    // 误杀相似但合法的章节如"作者的话")。
    // FNV-1a: 快于 crypto SHA(无同步开销/无依赖), 32 位空间对单本书(≤万章)冲突率可忽略;
    // 仅对 cleaned 长度 ≥ 200 的内容启用(短内容 hash 碰撞概率高 + 合法短章不该被误杀)。
    const CONTENT_HASH_DEDUP_THRESHOLD = 3
    const CONTENT_HASH_MIN_LEN = 200
    const contentHashCounts = new Map<string, number>()
    // 近重复检测(对标关关 EqualsChapter): 环形缓冲近 N 章的 shingle 集, 新章与之 Jaccard 比对
    // 精确 hash 只抓完全相同占位; 源站占位壳常有微差(空格/标点/随机后缀)需相似度判定
    const DUP_SIM_THRESHOLD: number = (rule.clean as any)?.duplicateSimilarity || 0
    const DUP_RING_SIZE = 20
    const dupRing: Set<string>[] = []
    let placeholderSkipped = 0
    let lastPlaceholderLogAt = 0
    /** bc: FNV-1a 32 位哈希(快, 无依赖, 单本书范围内冲突率可忽略) */
    const fnv1aHash32 = (s: string): string => {
      let h = 0x811c9dc5
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i)
        h = Math.imul(h, 0x01000193)
      }
      return (h >>> 0).toString(16)
    }
    // 59-A: 批量 DB 写 buffer —— 收集本批所有章节正文写入, Promise.all 结束后用 $transaction
    // 批量 flush(单次 fsync 替代逐章 fsync, SQLite delete 模式下采集耗时大幅降低).
    // 每批 while 循环迭代末尾清空, 生命周期严格与本批对齐.
    const pendingUpdates: PendingWrite[] = []
    const pendingCreates: Omit<PendingWrite, 'chId'>[] = []
    // 66: 自适应加速归零辅助 —— 任意源站失败路径(isFetchTimeout/章节抓取异常/create 失败)
    // 共用同一动作: speedupLevel=0 + successSinceLastSpeedup=0(慢加急退, 站点抖动一秒回基线)。
    // AbortError/HostGateTimeout 路径不计源站失败, 不调用本函数(保持当前加速档)。
    const resetAdaptiveSpeedup = (): void => {
      speedupLevel = 0
      successSinceLastSpeedup = 0
    }
    // ba: 写入 flush 阈值 —— happy path 累积至 ~2 批(24 章, 12/批 ×2)再 flush, 把
    // $transaction 的 fsync 次数从"每批 1 次"降到"每 ~2 批 1 次"(800 章 67 批 → ~33 次
    // fsync, SQLite WAL/delete journal 每次 fsync ~5-10ms, 节省 ~200-350ms 采集尾延).
    // 章节正文 buffer 在内存(每章 ~5KB cleaned, 24 章 ~120KB 峰值可控); 失败路径立即
    // flush(见 while 内 shouldFlush)保熔断精度, happy path 才享受累积收益.
    const WRITE_FLUSH_THRESHOLD = 24
    // ba: 提取 flush 为闭包 —— while 内条件调用 + 循环外末次 drain 共用同一逻辑.
    // 捕获 pendingUpdates/pendingCreates(done/consecutiveErrs/speedupLevel 等 let 变量
    // 按引用, 闭包内 ++/=0 直接反映到外层). rawUpdate/p2025 降级/统计回填/加速累计
    // 全部内聚于此, 与原 59-A 内联块逐行等价(零行为回归, 仅调用时机由"每批"变"阈值/失败/末批").
    const flushPending = async (): Promise<void> => {
      if (pendingUpdates.length === 0 && pendingCreates.length === 0) return
      // bc: 单条参数化 UPDATE SQL 构造(供阶段1 事务批量 + 降级逐条复用)。
      // 改用 $executeRaw 替代 db.chapter.update 的原因:
      //  ① Prisma update() 在 SQLite 下 UPDATE 后额外 SELECT 回读更新行(我们不消费返回值,
      //     SELECT 白跑), 800 章 × ~0.1ms SELECT ≈ 80ms 纯浪费; raw SQL 跳过此回读。
      //  ② Prisma runtime 每次update() 走模型校验 + SQL 生成 ~0.1-0.2ms, 800 章 ≈ 80-160ms;
      //     raw SQL SQL 字符串恒定, SQLite prepared statement 缓存命中, 仅参数绑定开销。
      //  ③ updatedAt 必须显式写入(@updatedAt 注解只在 Prisma update() 路径自动触发, raw SQL
      //     不拦截); 缺省会让 @@index([updatedAt]) 消费的查询(如"最近更新章节")拿到旧时间戳。
      //  ④ Prisma tagged template 自动参数化(无注入风险); null/Date/number/string 均正确绑定。
      // P2025 等价: $executeRaw 返回受影响行数(0=行不存在, 等价 Prisma P2025)→ 降级 create。
      const now = new Date()
      const rawUpdate = (w: PendingWrite) => {
        const content = w.storage === 'txt' ? null : w.cleaned
        const filePath = w.storage === 'txt' ? w.rel : null
        return db.$executeRaw`UPDATE "Chapter" SET "content" = ${content}, "filePath" = ${filePath}, "storage" = ${w.storage}, "wordCount" = ${w.plainLen}, "fetched" = ${1}, "contentStatus" = ${w.contentStatus}, "contentLength" = ${w.contentLength}, "sourceRuleId" = ${w.sourceRuleId}, "updatedAt" = ${now} WHERE "id" = ${w.chId}`
      }

      // 阶段1: 批量 update(happy path: 单事务单 fsync)
      const p2025Fallens: PendingWrite[] = []
      if (pendingUpdates.length > 0) {
        try {
          const results = await db.$transaction(pendingUpdates.map((w) => rawUpdate(w)))
          // $executeRaw 返回受影响行数(number); 0 = 行不存在(P2025 等价)→ 降级 create
          pendingUpdates.forEach((w, i) => {
            const r = results[i]
            if (typeof r !== 'number' || r === 0) p2025Fallens.push(w)
          })
        } catch {
          // 事务失败(大概率 P2025 某章被并发删除致整体回滚) → 降级逐条 raw update
          const results = await Promise.allSettled(pendingUpdates.map((w) => rawUpdate(w)))
          pendingUpdates.forEach((w, i) => {
            const r = results[i]
            if (r.status === 'rejected') {
              p2025Fallens.push(w)
            } else if (r.value === 0) {
              p2025Fallens.push(w)
            }
          })
        }
      }

      // 阶段2: 创建新章(无 chId 的 + P2025 降级的)
      // 效率优化: 批量 createMany 替代逐章 create(与书首建章 L1086 同模式)。SQLite 每独立
      // write 触发 journal+fsync, 逐章 create 在 flush 积累 ~24 章时 = 24 次 fsync; createMany
      // 单事务单 fsync。批量失败(P2025 某章 idx 冲突/真 DB 故障)降级回逐章 create 兜底,
      // 失败章计入 createFailures 走原 zz-d 语义(error+连败+加速归零), 行为与原实现逐章一致。
      const allCreates: PendingWrite[] = [
        ...pendingCreates.map((c) => ({ ...c, chId: '' })),
        ...p2025Fallens,
      ]
      let createFailures = 0
      if (allCreates.length > 0) {
        try {
          await db.chapter.createMany({
            data: allCreates.map((w) => ({
              bookId, idx: w.q.idx, title: w.q.title, url: w.q.url, volume: w.q.volume,
              content: w.storage === 'txt' ? null : w.cleaned,
              filePath: w.rel,
              storage: w.storage,
              wordCount: w.plainLen, fetched: true,
              contentStatus: w.contentStatus, contentLength: w.contentLength, sourceRuleId: w.sourceRuleId,
            })),
          })
        } catch {
          // 批量失败(大概率某章 idx 撞 @@unique([bookId, idx]) 或 P2025 书被删) → 降级逐章 create
          for (const w of allCreates) {
            try {
              await db.chapter.create({
                data: {
                  bookId, idx: w.q.idx, title: w.q.title, url: w.q.url, volume: w.q.volume,
                  content: w.storage === 'txt' ? null : w.cleaned,
                  filePath: w.rel,
                  storage: w.storage,
                  wordCount: w.plainLen, fetched: true,
                  contentStatus: w.contentStatus, contentLength: w.contentLength, sourceRuleId: w.sourceRuleId,
                },
              })
            } catch (e: unknown) {
              // zz-d: create 失败(P2025 书被删/真 DB 故障)必须计 error + 连败熔断推进
              createFailures++
              stats.errors++
              consecutiveErrs++
              // 66: create 失败属源站故障的下游表现 → 加速档归零
              resetAdaptiveSpeedup()
              const createErrMsg = e instanceof Error ? e.message : String(e)
              await this.log(taskId, 'error', `章节创建失败 ${w.q.title}: ${createErrMsg.slice(0, 100)}`)
            }
          }
        }
      }

      // 阶段3: 统计回填(成功 update 数 + 成功 create 数)
      const successCount = (pendingUpdates.length - p2025Fallens.length) + (allCreates.length - createFailures)
      stats.chaptersUpdated += successCount
      done += successCount
      progress.contentDone = done
      // 有成功章即重置连败计数(批内任意成功 = 站点部分可用, 不应触发熔断)
      if (successCount > 0) consecutiveErrs = 0
      // 66: 自适应加速累计 —— 本批 successCount 个无错章节累入, 达阈值升一档。
      if (successCount > 0 && speedupLevel < SPEEDUP_MULTIPLIERS.length - 1) {
        successSinceLastSpeedup += successCount
        while (successSinceLastSpeedup >= SPEEDUP_SUCCESS_THRESHOLD && speedupLevel < SPEEDUP_MULTIPLIERS.length - 1) {
          successSinceLastSpeedup -= SPEEDUP_SUCCESS_THRESHOLD
          speedupLevel++
          await this.log(taskId, 'info', `⚡ 自适应加速: 站点稳定, 采集间隔降至 ×${SPEEDUP_MULTIPLIERS[speedupLevel]} (档位 ${speedupLevel}/${SPEEDUP_MULTIPLIERS.length - 1})`)
        }
      }
      // 清空 buffer(下批/末次复用)
      pendingUpdates.length = 0
      pendingCreates.length = 0
      // 每批次保存进度(刷新 updatedAt, 防 recoverOnBoot 误判为僵尸)
      // 原 done>0 门控导致 flush 前 done=0 不保存, updatedAt 停留在启动时刻, HMR 后被误回收
      await this.saveProgress(taskId, progress, stats)
    }
    while (queue.length > 0) {
      if (rt.stopped || rt.epoch !== myEpoch) break
      while (rt.paused && !rt.stopped && rt.epoch === myEpoch) await sleep(600)
      if (rt.stopped || rt.epoch !== myEpoch) break

      // 在线调参即时生效: 每批次实时读任务行(原来用书首快照, 大部头中途调线程/间隔要等下一本书才生效)
      // 效率优化: DB 读降频至每 3 批一次(原每批一次, 800 章@batchSize=12 ≈ 67 次 DB roundtrip
      // 纯为在线调参; 调参是低频操作, 3 批延迟 ≈ 12-36s 可接受)。status 守卫(stopped/paused)
      // 是 rt.stopped/rt.epoch 主控路径的备份安全网(recoverOnBoot/直改 DB 场景), 3 批延迟不影响
      // 正常 UI 控制路径(controlInner 直接改 rt)。非读批用书首快照 nextThreads/nextInterval 兜底。
      let threads = nextThreads()
      let baseInterval = nextInterval()
      if (batchSeq === 0 || batchSeq % 3 === 0) {
        try {
          const live = await db.task.findUnique({
            where: { id: taskId },
            select: { threadMin: true, threadMax: true, intervalMin: true, intervalMax: true, status: true },
          })
          if (live) {
            // DB 状态守卫: 外部把任务改 paused/stopped(recoverOnBoot/管理操作)时, 内存循环同步停下,
            // 防止"内存运行中/DB已暂停"的僵尸状态各自为政
            if (live.status === 'stopped') { rt.stopped = true; rt.paused = false; break }
            if (live.status === 'paused') {
              if (!rt.paused) {
                rt.paused = true
                await this.log(taskId, 'warn', '检测到任务状态为暂停, 批次循环挂起(点击继续可恢复)')
              }
              continue
            }
            threads = randInt(clampMin(live.threadMin, live.threadMax), live.threadMax)
            baseInterval = randInt(clampMin(live.intervalMin, live.intervalMax), live.intervalMax)
          }
        } catch { /* 读取失败沿用书首快照 */ }
      }
      // 61: 自适应退避(反反爬) —— 连续章节失败时自动放大 minGapMs, 防止硬敲被限流/被拦
      // 站点触发 IP 封禁。连续失败 <3 不退避(正常抖动); ≥3 开始退避, 每多 2 次翻一档,
      // 上限 8x(1000ms→8000ms)。任意成功章在批末重置 consecutiveErrs=0(下方既有逻辑),
      // 退避自然衰减。退避只影响 minGapMs(同 host 准入间隔)与 batchSize/hostGate 队列深度,
      // 不改用户配置的 intervalMin/Max(在线调参语义不变, DB 值不被覆盖)。
      const backoffMultiplier = consecutiveErrs >= 3
        ? Math.min(8, Math.pow(2, Math.floor((consecutiveErrs - 3) / 2) + 1))
        : 1
      // 66: 自适应加速倍率(站点健康时主动降速) —— speedupLevel 取自 SUCCESS 链累计,
      // 与 backoffMultiplier 乘积决定 effective interval。退避生效时(consecutiveErrs>0)
      // speedupLevel 已被失败路径归零(下方 catch 内重置), 此处乘 1.0 不影响退避放大。
      const speedupMultiplier = SPEEDUP_MULTIPLIERS[speedupLevel]
      const interval = Math.max(
        SPEEDUP_FLOOR_MS,
        Math.round(baseInterval * backoffMultiplier * speedupMultiplier),
      )
      // 57-A 效率优化: 批次深度 threads×4 预取 —— gateFetch 的 acquireHostGate(limit=threads,
      // minGapMs=interval) 是真实限速闸门, 批次内多章排队等 acquire 即可; 取 4 倍深度填满
      // hostGate 等待队列, 杜绝"批次内 3 章跑完→Promise.all resolve→下一批 splice 重组"的
      // 毫秒级空转。守 HOST_GATE_WAIT_TIMEOUT_MS=30s: 第 N 章排队等待 ~(N-1)*minGapMs,
      // 12 章@1s 间隔 ≈ 11s 安全; 间隔 2s 时 4 倍=12 章 ≈ 22s 仍安全, 间隔 3s+ 时自动收回到
      // threads(不放大)避免触 30s 超时。原行为(批次=threads)在 minGapMs 已限速前提下吞吐不变,
      // 此优化纯粹消除批次间空闲间隙 + 减少 while 循环迭代次数(267 次→67 次)降低调度开销
      // 硬上限 24: 低间隔(加速档 3, interval≈600ms)时 4 倍预取 = threads×4 可达 24+, 但吞吐
      // 仍由 minGapMs 把控(1/interval), 多余深度只增队列内存与 flush 粒度无吞吐收益。钳 24
      // 兼顾预取收益(填满 hostGate 等待队列)与内存边界(每章 ~5KB cleaned + DB pending 行)
      const batchSize = Math.min(
        interval >= 3000 ? threads : Math.max(threads, threads * 4),
        24,
      )
      const batch = queue.splice(0, batchSize)
      progress.lastThread = threads
      progress.lastInterval = interval
      batchSeq++
      // 57-A: 批次日志降频 —— 每 5 批或线程/间隔变化时打一条, 避免大书采集时刷屏
      // 61: 退避生效时(backoffMultiplier>1)也立即打一条, 让用户感知自适应降速
      // 66: 加速档位变化时(speedupLevel !== lastLoggedSpeedupLevel)也立即打一条, 让用户感知自适应加速
      if (batchSeq === 1 || batchSeq % 5 === 0 || threads !== lastLoggedThread || interval !== lastLoggedInterval || backoffMultiplier > 1 || speedupLevel !== lastLoggedSpeedupLevel) {
        const backoffNote = backoffMultiplier > 1 ? ` ⚠自适应退避${backoffMultiplier}x(连续${consecutiveErrs}章失败)` : ''
        const speedupNote = speedupLevel > 0 ? ` ⚡自适应加速${speedupLevel}档(间隔×${SPEEDUP_MULTIPLIERS[speedupLevel]})` : ''
        await this.log(taskId, 'info', `⚙ 线程批次 #${batchSeq}: ${threads} 线程 × ${batch.length} 章 (累计已采${done}/${progress.contentTotal})${backoffNote}${speedupNote}`)
        lastLoggedThread = threads
        lastLoggedInterval = interval
        lastLoggedSpeedupLevel = speedupLevel
      }

      await Promise.all(
        batch.map(async (q) => {
          try {
            // 无URL章节(纯标题项/javascript:链接被 absolutize 置空): 无法抓取,
            // 保持未采集状态即可 —— 原实现照样 fetchPage('') 每批报 "Obscura: 无效 URL" 噪音错误
            if (!q.url) {
              stats.errors++
              await this.log(taskId, 'warn', `章节无有效链接, 跳过: ${q.title.slice(0, 60)}`)
              done++
              progress.contentDone = done
              return
            }
            // ff-b② 接线补全(gg-d): 章节请求同样携带 refererUrl=bookUrl —— 原先用
            // buildFetch(rule, fetchOverride) 原面, refererChain:true 时章节(数量最大的
            // 请求面)Referer 回退站点 origin, "目录/章节请求全链路"存档口径只有目录生效
            // (修前实证 verify-gg-d-referer-chain A3b); fetchCfg 未启用链时 === 原面(零回归)
            // zz-b: 当批随机间隔既作批次间 sleepGap 又作同 host 准入最小间隔 —— 同批多章
            // 请求同一 host 时按 minGapMs 排队节奏出门(在线调参改 intervalMin/Max 立即生效:
            // 本批 interval 变量已被上方 live 读取覆盖), 不再背靠背轰出去
            //
            // P1 反反爬(26-C #3): 章节首次失败时, 单次重试用 browser 引擎绕过挑战壳拦截。
            // HTTP/auto 引擎在 cf/JS 挑战壳下被拦, browser 渲染可绕过 —— 仅重试一次, 不
            // 改循环结构, 不在重试中再降级(避免 thundering herd); 控制流类异常(停止/
            // 换代 AbortError、hostGate 槽满 HostGateTimeout)非源站拦截直接外抛不重试,
            // 重试无意义且拖累停止响应。二次仍败 → 抛首次错误走外层 catch 按原口径分类
            // (isFetchTimeout/AbortError/HostGateTimeout/else 计 error/熔断/豁免)
            //
            // 效率优化(浏览器重试闸门): 原实现任意失败(除 Abort/HostGateTimeout)都触发浏览器
            // 重试, 但瞬态错误(超时/429/5xx/网络抖动)浏览器帮不上忙, 每次白等 2-6s。800 章
            // 5xx 风暴 = 100-300s 纯浏览器空转。改为仅对挑战信号(403/412/503 + "拦截/挑战"
            // 消息)重试浏览器, 瞬态错误直接外抛走外层 catch 的退避/熔断路径。预估省 50-90%
            // 浏览器重试调用, 兼顾反反爬能力(真正的挑战壳仍由浏览器突破)。
            let pageRes: FetchResult
            try {
              pageRes = await this.gateFetch(taskId, q.url, fetchCfg, { minGapMs: interval })
              // 疑似被拦不入库: 保持 fetched=false, 下次增量自动重试; 合法JSON体是API数据非挑战页, 放行
              if (pageRes.blocked && parseJsonBody(pageRes.html) === undefined) {
                throw new Error('章节页疑似被拦截(验证码/JS挑战)')
              }
            } catch (firstErr: any) {
              if (firstErr?.name === 'AbortError' || firstErr?.code === 'ABORT_ERR') throw firstErr
              if (firstErr?.name === 'HostGateTimeout') throw firstErr
              // 浏览器重试闸门: 仅对挑战壳类失败重试浏览器(浏览器渲染 2-6s/次, 瞬态错误重试纯浪费)。
              // 命中以下任一视为挑战信号 → 值得浏览器重试:
              //   - HTTP 403/412/503(典型 WAF/CF 挑战状态码)
              //   - 错误消息含"拦截"/"挑战"/"blocked"/"challenge"(含上方显式抛出的拦截错误 + fetcher
              //     内部"内容疑似被拦截"break 路径 + "浏览器渲染均失败"——后者意味着 auto 链内部已
              //     试过浏览器, 但长 waitMs 重试可能突破瞬时浏览器启动失败)
              // 命中以下任一视为瞬态信号 → 跳过浏览器重试(浏览器帮不上忙, 只拖慢采集):
              //   - isFetchTimeout(源站超时: 浏览器同样会超时)
              //   - HTTP 429(限流: 浏览器同样被限, 且 hostGate 已触发 30s 冷却)
              //   - HTTP 500/502/504(源站故障: 浏览器无能为力)
              //   - 网络层错误(无 status, 非 timeout): 浏览器 TLS 不同偶尔能过, 但收益低且实测
              //     多数是 DNS/连接重置 → 保守跳过, 让外层 catch 计 error 走熔断/退避
              const firstStatus = firstErr?.status || 0
              const firstMsg = String(firstErr?.message || '')
              const isChallenge =
                firstStatus === 403 || firstStatus === 412 || firstStatus === 503
                || /拦截|挑战|blocked|challenge/i.test(firstMsg)
              const isTransient =
                firstErr?.isFetchTimeout
                || firstStatus === 429
                || firstStatus === 500 || firstStatus === 502 || firstStatus === 504
              if (!isChallenge || isTransient) {
                // 瞬态错误或非挑战信号: 跳过浏览器重试, 直接外抛走外层 catch 分类
                throw firstErr
              }
              // 单次 browser 引擎重试: waitMs 提升到至少 2500ms 给挑战页注入充足时间
              try {
                pageRes = await this.gateFetch(
                  taskId, q.url,
                  { ...fetchCfg, engine: 'browser', waitMs: Math.max(fetchCfg.waitMs || 0, 2500) },
                  { minGapMs: interval },
                )
                // 浏览器响应恒为 HTML(非 JSON API), parseJsonBody 必返回 undefined —— 跳过该
                // 探测直接判 blocked, 省 一次 JSON.parse 开销
                if (pageRes.blocked) {
                  throw new Error('章节页浏览器渲染后仍疑似被拦截(验证码/JS挑战)')
                }
              } catch (secondErr: any) {
                if (secondErr?.name === 'AbortError' || secondErr?.code === 'ABORT_ERR') throw secondErr
                if (secondErr?.name === 'HostGateTimeout') throw secondErr
                throw firstErr
              }
            }
            const parsedC = await parseContent(q.url, pageRes.html, rule.content, contentFetchCfg)
            let cleaned = cleanContentHtml(parsedC.content, rule.clean)
            // 正文内嵌图片本地化(对标关关 PubContentImages + DownImage):
            // downloadContentImages=true 时下载正文 <img src> 转 webp 存 covers/, 重写为站内路径
            if ((rule.clean as any)?.downloadContentImages && /<img\b/i.test(cleaned)) {
              const imgSrcs = [...cleaned.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1])
              let rewritten = 0
              for (const src of imgSrcs.slice(0, 20)) { // 每章上限 20 图, 防图墙刷流量
                const abs = absolutize(src, q.url)
                if (!/^https?:\/\//i.test(abs)) continue
                try {
                  const ires = await fetchBinary(abs, contentFetchCfg)
                  if (!ires?.buf) continue
                  const savedName = await saveContentImage(ires.buf, abs)
                  if (savedName) {
                    cleaned = cleaned.split(src).join(`/api/public/cover?file=${encodeURIComponent(savedName)}`)
                    rewritten++
                  }
                } catch { /* 单图失败不断章, 保留外链 */ }
              }
              if (rewritten > 0) stats.imagesSaved = (stats.imagesSaved || 0) + rewritten
            }
            // 63: 单遍剥壳优化 —— 原实现 HTML 模式下 cleaned.replace(/<[^>]+>/g,'') 跑两遍
            // (一次算 plainLen, 一次给 saveChapterTxt), 800 章@~5KB cleaned ≈ 4MB 正则扫描
            // 被白跑一遍; plainText 模式下 cleanContentHtml 出口已是纯文本无标签, 原实现仍跑
            // 一次 <[^>]+> 正则(匹配 0 次但仍全串扫描), 同样浪费。改为单遍:
            //  - plainText 模式: cleaned.length 即纯文本长度(零正则); txt 入库只做 \n{3,} 折叠
            //  - HTML 模式: 单次剥壳得到 stripped, plainLen=stripped.length, txt 入库复用 stripped
            // 行为零回归: 两模式产出与原 <[^>]+>.length + .replace(/\n{3,}/g,'\n\n') 逐字节一致
            const isPlainText = rule.clean?.plainText === true
            let plainLen: number
            let plainForTxt: string
            if (isPlainText) {
              plainLen = cleaned.length
              // plainText 出口段落已 \n\n 连接; 广告清洗/控制字符剥离后偶发 3+ 连续换行, 折叠到 2
              plainForTxt = /\n{3,}/.test(cleaned) ? cleaned.replace(/\n{3,}/g, '\n\n') : cleaned
            } else {
              const stripped = cleaned.replace(/<[^>]+>/g, '')
              plainLen = stripped.length
              plainForTxt = /\n{3,}/.test(stripped) ? stripped.replace(/\n{3,}/g, '\n\n') : stripped
            }
            const chId0 = q.chId || idMap.get(q.url)
            let rel: string | null = null
            // bc: 内容哈希去重检测 —— 在 txt 落盘/DB push 之前检查, 命中即跳过本章全部写入
            // (txt 文件也不落盘, DB 不 push, 章节保持 fetched=false)。仅在 cleaned 长度 ≥
            // CONTENT_HASH_MIN_LEN 时启用: 短内容(如空章/极短章)hash 碰撞概率高且合法短章
            // 不该被误杀。同一本书内同一 hash 出现 ≥3 次判定为占位正文(阈值 3: 1-2 次巧合
            // 可能, ≥3 次几乎必然是站点占位壳)。跳过的章节计入 done(进度条前进) +
            // placeholderSkipped(统计), 不计入 errors/不触发熔断(占位非源站故障)。
            if (cleaned.length >= CONTENT_HASH_MIN_LEN) {
              const hash = fnv1aHash32(cleaned)
              const count = (contentHashCounts.get(hash) || 0) + 1
              contentHashCounts.set(hash, count)
              if (count >= CONTENT_HASH_DEDUP_THRESHOLD) {
                placeholderSkipped++
                done++
                progress.contentDone = done
                // 节流日志: 首次跳过 + 此后每 10 次打一条, 避免刷屏
                if (placeholderSkipped === 1 || placeholderSkipped - lastPlaceholderLogAt >= 10) {
                  await this.log(taskId, 'warn', `bc: 疑似占位正文跳过 (内容哈希 ${hash} 在本书已出现 ${count} 次): ${q.title.slice(0, 60)}; 章节保持未采集, 下次增量重试`)
                  lastPlaceholderLogAt = placeholderSkipped
                }
                return
              }
              // 近重复检测(对标关关 EqualsChapter): 与环形缓冲近 N 章 Jaccard 比对
              // 精确 hash 漏网的微差占位壳(空格/标点/随机后缀)在此拦截
              if (DUP_SIM_THRESHOLD > 0) {
                const sh = shingles(cleaned)
                let nearDup = false
                for (const prev of dupRing) {
                  if (jaccard(sh, prev) >= DUP_SIM_THRESHOLD) { nearDup = true; break }
                }
                if (nearDup) {
                  placeholderSkipped++
                  done++
                  progress.contentDone = done
                  if (placeholderSkipped === 1 || placeholderSkipped - lastPlaceholderLogAt >= 10) {
                    await this.log(taskId, 'warn', `bc: 疑似近重复占位跳过 (相似度≥${DUP_SIM_THRESHOLD}): ${q.title.slice(0, 60)}; 章节保持未采集`)
                    lastPlaceholderLogAt = placeholderSkipped
                  }
                  return
                }
                // 入环(保持最近 N 章)
                dupRing.push(sh)
                if (dupRing.length > DUP_RING_SIZE) dupRing.shift()
              }
            }
            // 59-A: 批量 DB 写优化 —— 正文内容不再逐章 update, 而是收集到 pendingWrites
            // 在 Promise.all 结束后用 $transaction 批量 flush(SQLite delete 模式下每独立
            // write 都触发 journal+fsync, 800 章=800 次 fsync; 事务批量化降至每批 1 次 fsync).
            // txt 模式文件写盘(saveChapterTxt)仍即时执行(I/O 并行, 不走 DB 事务).
            // oo-① P2025 兜底语义保留: 批量事务因某章被并发删除而整体回滚时, 降级到逐条
            // update + create 兜底, 与原实现逐章 .catch(()=>false)+create 行为完全一致.
            if (taskCfg.storageMode === 'txt') {
              rel = await saveChapterTxt(bookId, q.idx, q.title, plainForTxt)
            }
            const storage = taskCfg.storageMode === 'txt' ? 'txt' : 'db'
            // 内容完整性校验(checktxt): 判定 ok/empty/truncated/failed + 实际长度
            const { status: cStatus, length: cLen } = computeContentStatus(cleaned, plainLen)
            if (chId0) {
              pendingUpdates.push({ chId: chId0, q, rel, cleaned, plainLen, storage, contentStatus: cStatus, contentLength: cLen, sourceRuleId: taskCfg.id || '' })
            } else {
              pendingCreates.push({ q, rel, cleaned, plainLen, storage, contentStatus: cStatus, contentLength: cLen, sourceRuleId: taskCfg.id || '' })
            }
          } catch (e: any) {
            if (e?.isFetchTimeout) {
              // ee-d: 源站超时不再被 x-a 停止豁免分支静默吞掉(修前: 零日志/不计 errors/
              // 慢站对 hostGate 不可见) —— 计失败+可见日志(与列表页/浏览器链 TimeoutError 口径一致),
              // 章节保持 fetched=false, 增量重试照常优先; hostGate 连败已由 gateFetch 统一喂
              stats.errors++
              consecutiveErrs++
              // 66: 源站超时是站点承压信号 → 自适应加速立即归零(慢加急退)
              resetAdaptiveSpeedup()
              await this.log(taskId, 'error', `章节失败(源站超时) ${q.title.slice(0, 60)}: ${q.url.slice(0, 120)}`)
            } else if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') {
              // 修复(x-a): 停止/换代造成的中止不计章节失败(防停止时批量刷错误+errors虚高)
              // 章节保持 fetched=false, 下次增量照常优先重采
              // 66: 中止是控制信号非源站故障, 不归零加速档(下次同等健康度可继续加速)
            } else if (e?.name === 'HostGateTimeout') {
              // bb-d: 同站并发闸门槽满等待超时 — hostGate 限流保护(引擎侧)而非源站故障,
              // 不计 errors/不计源站连续失败; 章节保持 fetched=false, 稍后增量重试可恢复
              // 66: hostGate 槽满是引擎侧限流非源站故障, 不归零加速档
              await this.log(taskId, 'warn', `章节 ${q.title.slice(0, 60)} 同站并发闸门等待超时(host:${hostGateKeyOf(q.url) || '未知'}, 该站并发已达上限), 章节保持未采集; 稍后增量重试可恢复`)
            } else {
              stats.errors++
              consecutiveErrs++
              // 66: 章节抓取异常(挑战壳/网络层错误等) → 自适应加速立即归零
              resetAdaptiveSpeedup()
              await this.log(taskId, 'error', `章节失败 ${q.title}: ${e?.message?.slice(0, 100)}`)
            }
          }
        })
      )

      // ba: 累积写入 flush —— 59-A 原每批必 flush; 现改为 happy path 累积至
      // WRITE_FLUSH_THRESHOLD(~2 批)或末批(queue 空)再 flush, 把 fsync 次数砍半.
      // 关键: consecutiveErrs>0 时立即 flush —— 连败计数仅在 flush 时按 successCount
      // 重置(line 1250), 推迟 flush 会令失败批次间的成功无法及时清零, 误触
      // CIRCUIT_ERROR_LIMIT(20). 故"任何失败 → 当批即 flush"保熔断精度, happy path
      // 才享受累积收益. flushPending 内部已 guard 空 buffer, 此处条件可直接调用.
      const pendingCount = pendingUpdates.length + pendingCreates.length
      if (pendingCount > 0 && (pendingCount >= WRITE_FLUSH_THRESHOLD || consecutiveErrs > 0 || queue.length === 0)) {
        await flushPending()
      }
      // tt-c: 连续错误熔断检查(每批次末) —— 达阈值即刻中止, 不再继续敲站点
      if (consecutiveErrs >= CIRCUIT_ERROR_LIMIT) {
        await this.log(taskId, 'error', `🔴 熔断中止: 连续 ${consecutiveErrs} 章采集失败(上游站点异常/被反爬拦截), 停止继续请求以保护站点与出口 IP; autoRefresh 任务将按计划自动重试`)
        await this.saveProgress(taskId, progress, stats)
        const cbErr = new Error(`连续 ${consecutiveErrs} 章采集失败, 触发连续错误熔断(阈值 ${CIRCUIT_ERROR_LIMIT})`)
        ;(cbErr as any).isCircuitBreak = true
        throw cbErr
      }
      // 57-A: 移除批次间 sleepGap(interval) —— gateFetch 的 acquireHostGate 已通过
      // minGapMs=interval 限速(同 host 相邻准入最小间隔), 批次间再 sleepGap 等于双重
      // 节流, 800 章@1000ms 间隔实测耗时翻倍(批次背靠背衔接后吞吐贴近 1/minGapMs 理论上限)。
      // 节奏完全由 minGapMs 把控(用户配 intervalMin/Max 即限速语义, 不变); 暂停/停止/换代
      // 检查点仍在 while 循环头部每批复查(批次深度 threads×4, 单批耗时 ≤12s 可接受)。
      // 注: 列表页/书籍页之间的 sleepGap 保留 —— 那些是单次请求间的礼貌间隔, 无 gateFetch 限速。
    }
    // ba: 循环外末次 flush —— while 内 happy path 累积未达阈值/无失败的 pending 在此 drain.
    // 必须在 agg 聚合(line 1486, 按 fetched=true 统 wordCount)之前 flush, 否则刚抓到的章节
    // fetched 仍为 false 不进统计; break(停止/漂移)路径同样执行: 把已抓正文落库, 下次增量
    // 不重采. flushPending guard 空 buffer, 无 pending 时零开销(单次 length 判断).
    await flushPending()
    // 收尾保存: 原先仅靠 done===contentTotal 触发, contentTotal 因队列追加/失败章偏低时进度会停在旧值
    // jj-d: epoch 漂移(被新一轮 start 取代)时跳过 —— 进度权归新循环, 旧循环的过期对象不得回滚其刚写进度
    if (rt.epoch === myEpoch) await this.saveProgress(taskId, progress, stats)

    // 更新书籍统计(停止/漂移同样执行: wordCount/latestChapter 反映已采实况, 对恢复采集有益)
    const agg = await db.chapter.aggregate({ where: { bookId, fetched: true }, _sum: { wordCount: true }, _count: true })
    // 数据清洗范围: 最新章节字段同样走 cleanChapterTitle + 规则 adPatterns(与章节表
    // Chapter.title 入库同口径), 不再裸存 tocItems 原始标题(可能残留站点尾巴/广告词)。
    // cleanChapterTitle 对空标题返回"未命名章节", 此处还原为空串保持 latestChapter 语义
    const lastTocTitle = tocItems[tocItems.length - 1]?.title
    const lastChapterCleaned = lastTocTitle ? cleanChapterTitle(lastTocTitle, bookName, adPats) : ''
    const latestChapter = lastChapterCleaned && lastChapterCleaned !== '未命名章节'
      ? lastChapterCleaned.slice(0, 100)
      : ''
    await db.book.update({
      where: { id: bookId },
      data: {
        wordCount: agg._sum.wordCount || 0,
        latestChapter,
      },
    }).catch(() => {})

    // bd: SQLite WAL checkpoint(PASSIVE) per-book —— 长跑采集下 chapter 表海量写入使 WAL 文件
    // 持续增长(无显式 checkpoint 时由 SQLite 自治在 1000 页阈值后触发, 但 PASSIVE 模式下可能
    // 因忙 reader 跳过实际合并, WAL 文件可膨胀到数百 MB). 大 WAL 三处代价:
    //   ① 每次写事务 commit 时 fsync WAL 末尾页面耗时随 WAL 大小线性增长(实测 100MB WAL 比
    //      1MB WAL commit 慢 3-5x)
    //   ② 进程崩溃/异常退出后下次启动 SQLite 自动 checkpoint 整个 WAL, 启动延迟与 WAL 大小成正比
    //   ③ WAL 文件占据额外磁盘空间(prisma SQLite 默认 journal_mode=WAL, 与 .db 同目录的 .db-wal)
    // 每本书写完后(此时本 batch 已无在途写)主动 PASSIVE checkpoint: 把 WAL 中已完成事务合并
    // 回主 db 文件, WAL 截短到活跃段。PASSIVE 不会阻塞 reader/不等待 busy 退出, 失败静默(无
    // 副作用, 下本结尾再试)。$executeRaw 返回 0(PRAGMA 不影响行)忽略返回值。同样适用停止/
    // 漂移路径: 这些路径仍写了 chapter 行, checkpoint 收益相同。
    await db.$executeRaw`PRAGMA wal_checkpoint(PASSIVE)`.catch(() => {})

    // jj-d: 停止/漂移后短路 —— "完成"日志/下拉词网络抓取/booksDone 计数属"本轮推进"语义:
    // 修前停止一册未采完的书仍会(1)误记"《书》完成"(2)发下拉词引擎网络请求(最长8s, 拖住
    // 停止收尾)(3)booksDone 虚增(书未采完)(4)旧进度回写; 漂移时同理且全部归新循环所有
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'
    // bc: 完成日志附占位跳过计数(若 >0), 便于管理员判断"实际入库章节数 < 目录章节数"的根因
    const phNote = placeholderSkipped > 0 ? ` (占位跳过${placeholderSkipped}章, 下次增量重试)` : ''
    const filterNote = filteredChapters > 0 ? ` (标题过滤${filteredChapters}章)` : ''
    // 增量断点: 更新 lastChapterIdx(最后采集章 idx), 下轮从此之后优先采
    // 内容完整性: 统计非 ok 章数, 附日志便于管理员判断质量
    const nonOkCount = await db.chapter.count({ where: { bookId, contentStatus: { not: 'ok' } } }).catch(() => 0)
    const qualityNote = nonOkCount > 0 ? ` | 内容质量: ${done - nonOkCount}/${done} ok (${nonOkCount}章待重采)` : ''
    await db.book.update({ where: { id: bookId }, data: { lastChapterIdx: tocItems.length } }).catch(() => {})
    await this.log(taskId, 'success', `《${bookName}》完成: ${done}章正文已采集 (共${tocItems.length}章)${phNote}${filterNote}${qualityNote}`)

    // ---------- 6. 搜索引擎下拉关键词 ----------
    // ab-b 注(设计如此): 下拉词走外部搜索引擎(suggest.ts 直连), 不经 gateFetch、不传 minGapMs
    // P1 反反爬(26-C #9): 透传规则 fetchConfig.proxyUrl 给 fetchSuggestKeywords —— 5 个
    // 搜索引擎请求经代理出口 IP, 避免单 IP 高频被搜索引擎限速封禁
    if (taskCfg.autoSuggest && bookName) {
      try {
        const sug = await fetchSuggestKeywords(bookName, 12, fetchCfg.proxyUrl)
        const words = mergeSuggestWords(bookName, sug, 25)
        let added = 0
        for (const w of words) {
          await db.bookTag.upsert({
            where: { bookId_tag: { bookId, tag: w } },
            create: { bookId, tag: w, source: 'suggest' },
            update: {},
          }).then(() => { added++ }).catch(() => {})
        }
        stats.suggestWords += added
        const okEngines = sug.filter((s) => s.ok).map((s) => s.engine).join(',')
        await this.log(taskId, 'success', `下拉关键词: ${added}个 (${okEngines || '引擎均不可达, 稍后可手动刷新'})`)
      } catch (e: any) {
        await this.log(taskId, 'warn', `下拉关键词失败: ${e?.message?.slice(0, 80)}`)
      }
    }

    // ---------- 7. 后台自动翻译(采集收尾 fire-and-forget) ----------
    // 翻译服务可用时(ENABLE_TRANSLATE=1 且 translate-service 已启动), 自动把本书入翻译队列。
    // 队列内部逐本串行翻译(CPU MT 单核跑), 不阻塞采集循环; 断点续译: 已译章节自动跳过。
    // 翻译服务不可用时静默跳过(零开销, 不报错); 繁体即时转换不受影响(OpenCC 进程内)。
    void autoTranslateBook(bookId, bookName)

    progress.booksDone++
    await this.saveProgress(taskId, progress, stats)
    return 'ok'
  }

  private async saveProgress(taskId: string, progress: TaskProgress, stats: TaskStats) {
    // P2025 噪音修复(dd-b, bb-g 存档竞态): 任务被删除后 stop 收尾的 saveProgress 对已删行
    // update 抛 P2025 —— prisma log:['error'] 层在查询失败【瞬间】即打出 "prisma:error …P2025"
    // (P7 实测经 console.log 落 stdout→dev.log, verify 探针实证), catch 只能吞异常追不回日志。
    // 故采用先查存在性: 任务已删=进度无处可写, 属预期终态, 静默跳过(零 prisma error 输出);
    // 查得存在后才 update —— 正常路径仅多一次主键探测(SQLite 本地, 可忽略), 落库行为不变。
    // 查后删除的微秒级竞态窗口仍由 catch 兜底: P2025 静默(此时日志已打出, 有界罕见),
    // 其余异常降为自有 warn(不经 prisma error 层); 整体保持"saveProgress 永不抛"契约
    try {
      const exists = await db.task.findUnique({ where: { id: taskId }, select: { id: true } })
      if (!exists) return
      await db.task.update({
        where: { id: taskId },
        data: { progress: JSON.stringify(progress), stats: JSON.stringify(stats) },
      })
    } catch (e: any) {
      if (e?.code === 'P2025') return
      console.warn(`[runner] saveProgress 落库失败(task:${taskId}): ${String(e?.message || e).slice(0, 140)}`)
    }
  }

  /** 61: 封面后台下载(fire-and-forget) —— 不阻塞 TOC/章节采集关键路径。
   *  由 crawlOneBook 在书籍入库后启动, 全程异步: 下载封面 → 转 webp → 回填 book.cover。
   *  失败静默(cover 非关键数据, 下载失败保留原封面/空封面); epoch 漂移时停止后写入(旧轮
   *  不再拥有任务, 但封面回填无害 — bookId 仍有效, P2025 兜底书被删场景)。
   *  ab-b 注(保留): 封面 fetchBinary 直连外部 CDN, 不经 gateFetch 同站闸门; 透传 proxyUrl
   *  与采集主链路出口 IP 一致(反 IP 关联指纹)。fetchOverride 优先级最高(任务级代理覆盖规则级) */
  private async downloadCoverInBackground(
    taskId: string,
    bookId: string,
    coverUrl: string,
    rule: RuleConfig,
    fetchOverride: Partial<FetchConfig>,
    stats: TaskStats,
    rt: TaskRuntime,
    myEpoch: number,
  ): Promise<void> {
    try {
      const bin = await fetchBinary(coverUrl, { ...buildFetch(rule, fetchOverride, taskId), engine: 'http' })
      if (!bin) return
      const saved = await saveCoverWebp(bin.buf, `book_${Date.now()}_${Math.floor(Math.random() * 9999)}`)
      if (!saved) return
      // 回填 cover: P2025(书被并发删除)静默跳过; 其余 DB 故障也静默(cover 非关键)
      await db.book.update({ where: { id: bookId }, data: { cover: saved } }).catch((e: any) => {
        if (e?.code === 'P2025') return
        // 非删除型故障: 记 warn 但不抛(fire-and-forget 调用方 .catch 兜底)
        console.warn(`[runner] 封面回填失败(book:${bookId}): ${String(e?.message || e).slice(0, 120)}`)
      })
      stats.coversSaved++
      // epoch 漂移/停止后仍记日志(bookId 封面已回填, 日志供管理员排查; log 自身 P2025 兜底)
      await this.log(taskId, 'success', `封面已转存webp(后台): ${saved}`)
    } catch (e: any) {
      // 下载/转换失败: 静默 warn(不抛, fire-and-forget 调用方 .catch 兜底; cover 缺失不影响采集)
      // epoch 漂移后旧轮仍可能走到此分支 — 日志写"旧轮"无意义, 但 log 表自身不区分轮次, 可接受
      if (rt.epoch === myEpoch) {
        await this.log(taskId, 'warn', `封面下载失败: ${e?.message?.slice(0, 80)}`).catch(() => {})
      }
    }
  }
}

// ---------- 模块加载即触发一次启动恢复 (Task 12-A P2) ----------
// 原 stats/route.ts 在 GET 内懒触发 recoverOnBoot: 管理面板未打开时启动恢复永不执行,
// 服务重启后 running 状态任务长期滞留且 autoRefresh 定时器不重排。改模块加载即触发,
// runner.ts 首次被任何 admin 路由(stats/books/tasks 各 route)导入即启动恢复;
// recoverOnBoot 自带 __novelRecoveredAt 单次守卫, 重复触发幂等。
// 错误改用 console.error 显式记录(原 .catch(()=>{}) 静默吞错导致任务永久标 running 无反馈)。
void TaskRunner.instance.recoverOnBoot().catch((e: unknown) => {
  console.error('[runner] recoverOnBoot failed:', (e as Error | undefined)?.message || e)
})

// ---------- 工具 ----------
function randInt(min: number, max: number): number {
  min = Math.max(1, min || 1)
  max = Math.max(min, max || min)
  return Math.floor(Math.random() * (max - min + 1)) + min
}
function clampMin(a: number, b: number): number {
  return Math.min(a || 1, b || 1)
}
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
/** jj-d: 可中断批次间隔睡眠 — 停止/暂停/换代不再睡满 interval(修前 stop/pause 要等
 *  intervalMax 全额到点才在下一检查点生效, 长间隔配置下响应时延线性于 interval)。
 *  happy path(无控制信号)仍睡满原时长, 采集节奏零变化; 每 600ms 切片探测一次,
 *  与暂停等待循环同粒度; 暂停提前返回后由循环头部的暂停等待接管 */
async function sleepGap(ms: number, rt: TaskRuntime, myEpoch: number): Promise<void> {
  const deadline = Date.now() + Math.max(0, ms)
  while (Date.now() < deadline) {
    if (rt.stopped || rt.paused || rt.epoch !== myEpoch) return
    await sleep(Math.min(600, deadline - Date.now()))
  }
}
function safeJson<T>(s: string | null | undefined): Partial<T> {
  try { return s ? JSON.parse(s) : {} } catch { return {} }
}

function parseFetchOverride(raw: string | null | undefined): Partial<FetchConfig> {
  try {
    // 深消毒: task.fetchConfig 是管理员可编辑的 JSON 字符串, 脏值(字符串 "3" 作 retries
    // 参与 "3"+1="31" 次拼接/超大 timeout/未知键)经白名单重建后不再进入 fetcher
    return raw ? sanitizeFetchConfig(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

/** buildFetch: 规则 fetch 段 + 任务覆盖 + 任务隔离 scope(借鉴关关: 多任务并行时
 *  同站不同任务的 Cookie 罐/UA 域钉扎按 taskId 命名空间隔离, 毒化会话互不感染) */
function buildFetch(rule: RuleConfig, override: Partial<FetchConfig>, scope?: string): Partial<FetchConfig> {
  return { ...rule.fetch, ...override, ...(scope ? { scope } : {}) }
}

