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
import { acquireHostGate, releaseHostGate, reportHostSuccess, reportHostFailure, reportHostRateLimited, hostGateSnapshot, hostGateKeyOf, hostSpeedupMultiplier } from './hostgate'
import { parseList, parseBook, parseToc, parseContent, parseJsonBody, absolutize } from './parser'
import { cleanContentHtml, cleanIntro, cleanChapterTitle, cleanTextField, applyFontMap, t2sText } from './cleaner'
import { ensureFontMap } from './fontmap'
import { shingles, jaccard } from './compare'
import { reorderToc } from './sorter'
import { saveChapterTxt, saveCoverWebp, saveContentImage, deleteBookTxt, ensureDirs, deleteCoverFile } from './storage'
import { isPlaceholderSourceBytes } from './cover-guard'
import { detectIllegalBook, detectIllegalChapter, type ContentGuardConfig } from './content-guard'
import { smartCategory, smartCompleteDetect } from './smart'
import { fetchSuggestKeywords, mergeSuggestWords } from './suggest'
import { autoTranslateBook } from '@/lib/translate'

type ControlAction = 'start' | 'pause' | 'stop'

/** 59-A: 批量 DB 写 buffer 条目 —— 章节正文写入收集结构, 用于 $transaction 批量 flush
 *  两阶段并行(Phase A 元信息+目录 / Phase B 正文)后, pending buffer 跨书聚合,
 *  bookId 字段供 flushPending 的 createMany 路径定位归属书籍(原单本闭包变量已提为字段) */
interface PendingWrite {
  bookId: string          // 跨书 flush 时 createMany/降级 create 需要归属 bookId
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
  phase: 'idle' | 'discovery' | 'meta' | 'content' | 'done'
  phaseNote?: string
  discovered: number
  /** Phase A 元信息+目录并行进度(对标关关多任务并行: 列表书籍批量抓元信息/封图/目录) */
  metaDone: number
  metaTotal: number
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
  /** 鉴黄拦截/书级过滤跳过的书籍计数(content-guard + filterNovelNames) */
  skipped?: number
}

function emptyProgress(): TaskProgress {
  return { phase: 'idle', discovered: 0, metaDone: 0, metaTotal: 0, booksDone: 0, booksTotal: 0, tocTotal: 0, contentDone: 0, contentTotal: 0 }
}
function emptyStats(): TaskStats {
  return { booksCreated: 0, booksUpdated: 0, chaptersCreated: 0, chaptersUpdated: 0, coversSaved: 0, errors: 0, suggestWords: 0 }
}

// ================== 两阶段并行采集类型 ==================
// 借鉴关关"多任务并行 + 单任务串行"模型:
//   Phase A(元信息+目录并行): 列表书籍批量并行抓取书籍页(名称/作者/类别/状态/简介/封图) + 目录页,
//     入库 book + chapter 行(含 A/B/C/D idx 重排), 产出每本书的 BookManifest(章节队列 + 去重状态).
//   Phase B(正文并行): 跨书合并所有 manifest 的章节队列为全局 pool, worker pool 并行抓正文,
//     全局 PendingWrite buffer 聚合 flush, per-book remaining 归零触发 finalizeBook.
//   HostGate 按站限流天然跨书共享(同站排队/跨站并行), 任务级 cookieJar(scope=taskId)零回归.

/** Phase A 产出 —— 单本书的元信息+目录采集结果, 含已建好的 chapter 行队列 + per-book 去重状态 */
interface BookManifest {
  bookId: string
  bookName: string
  bookUrl: string
  tocItems: TocItem[]
  queue: { chId?: string; title: string; url: string; volume: string; idx: number }[]
  fetchCfg: Partial<FetchConfig>           // 含 refererUrl=tocUrl, pageFetch(章节请求面)
  contentFetchCfg: Partial<FetchConfig>    // parseContent 用(含 pageFetch)
  errPattern: string                       // computeContentStatus 用
  rule: RuleConfig
  taskCfg: { id: string; ruleId: string; recrawlMode: string; storageMode: string; smartCategory: boolean; smartComplete: boolean; autoSuggest: boolean }
  listFields?: { name?: string; author?: string; intro?: string; category?: string }
  adPats: string[] | undefined
  detectedStatus: 'completed' | 'ongoing' | 'unknown'
  // 动态字体映射表(aaawz 字体随会话轮换, collectBookMeta 从 toc API 响应提取 font.url
  // 后由 fontmap.ts ensureFontMap 按字体 URL 生成/缓存; Phase B 正文清洗注入用)
  fontMap?: Map<number, number>
  // per-book 去重状态(对标关关 EqualsChapter 本书范围内比对)
  contentHashCounts: Map<string, number>
  dupRing: Set<string>[]
  placeholderSkipped: number
  filteredChapters: number
  // Phase B 跟踪
  remaining: number     // 待处理章节数, 归零触发 finalizeBook
  chaptersDone: number  // 已成功采集章节数(不含 placeholder/no-url)
  finalized: boolean
}

/** Phase B 跨书共享状态 —— 原 crawlOneBook 闭包内的熔断/pending buffer 提为全局
 *  (加速档位已迁至 hostgate per-host 持久层, 不再属于 per-book 状态) */
interface SharedContentState {
  consecutiveErrs: number
  pendingUpdates: PendingWrite[]
  pendingCreates: Omit<PendingWrite, 'chId'>[]
  done: number                       // 全局已采集计数(含 placeholder/no-url)
  batchSeq: number
  lastLoggedThread: number
  lastLoggedInterval: number
}

/** 单章采集结果 —— crawlChapterTask 返回, 供 crawlBookContent 统计/熔断/per-book 跟踪 */
type ChapterTaskResult = 'ok' | 'placeholder' | 'no-url' | 'timeout' | 'abort' | 'hostgate' | 'error'

/** tt-c: 任务级连续错误熔断阈值 —— 连续 N 个真实章节失败(超时/抓取异常)即中止本书并上抛,
 *  任务转 error 终态(autoRefresh 自动重试自愈)。20 的量级: 正常抖动(单章偶败)远够不着,
 *  站点改版/被全量拦截时 2~3 个批次内即熔断, 不再硬敲 */
const CIRCUIT_ERROR_LIMIT = 20

/** zz-b: 429 限流特征(blocked 壳页体内容, 大小写不敏感)——命中走限流冷却(reportHostRateLimited)
 *  而非连败降额链; 403/验证码等其余特征维持既有降额链不变 */
const RATE_LIMIT_HINT_RE = /429|rate[ _-]?limit|too many requests/i

/** 66: 自适应加速已迁至 hostgate.ts(per-host 持久层) —— 原 per-book 层每本书/每轮
 *  补漏都要 25×3 次成功重新预热到满档, 增量轮次(每书仅数章新章)永远到不了满档,
 *  长期节流在基线节奏(慢 2~3 倍); 迁移后同 host 跨书/跨轮/跨任务共享健康档位
 *  (满档即刻生效), 失败/429 瞬时回档语义不变(runner 的 reportHostFailure/
 *  reportHostRateLimited 调用点自动带动回档)。hostSpeedupMultiplier(url) 每请求读取。
 *  SPEEDUP_FLOOR_MS 保留为 runner 侧最终下限钳(实际节奏下限由 hostgate rateScale
 *  min 0.3 进一步保证) */
const SPEEDUP_FLOOR_MS = 300

/** 新书"最新章优先"策略(采集策略优化): 新书全量正文入库需小时级, 期间读者打开书籍
 *  页全是空正文。队列改为【尾部最新 N 章先行(升序) → 其余头部(升序)】, 首批请求覆盖
 *  最近更新章节, 书籍几分钟内即可读; 历史章节按原序回填。仅对【新建】书生效(增量书
 *  queue 本来就只剩新章, 无需重排)。目录超过 LATEST_FIRST_MIN_QUEUE 章才启用 */
const LATEST_FIRST_MIN_QUEUE = 60
const LATEST_FIRST_COUNT = 30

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
        await this.log(taskId, 'success', `▶ 任务启动 [${task.name}] 模式:${task.mode === 'single' ? '单本' : task.mode === 'library' ? '全库续采' : '范围'} 重采:${task.recrawlMode === 'full' ? '完全覆盖' : '增量更新'} 存储:${task.storageMode === 'db' ? '数据库' : 'TXT文件'} 线程:${task.threadMin}~${task.threadMax} 间隔:${task.intervalMin}~${task.intervalMax}ms`)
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
        // jj-e: 手动停止视为用户明确意图, 同时取消已排定的自动刷新, 并落库关闭 autoRefresh ——
        // 否则 recoverOnBoot 会把 status='stopped' 的任务当"崩溃遗留"重新排定自动刷新,
        // 服务重启后用户已停止的任务自行复活(zombie 采集任务)。
        this.cancelAutoRefresh(taskId)
        await db.task.update({ where: { id: taskId }, data: { status: 'stopped', autoRefresh: false } })
        await this.log(taskId, 'warn', '⏹ 任务已停止(自动刷新已关闭)')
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
      if (cfg.task.mode === 'library') {
        // 一键续采(resync): 队列不来自列表页发现, 而是库内本规则来源的全部书籍
        // (/api/admin/books/resync 按来源规则分组创建 library 任务)。旧书在前
        // (updatedAt 升序稳定推进), 已有章节由增量去重幂等跳过(storage.ts
        // "已存在即跳过"), 每本仅补采源站新章节/补齐缺失章节; 上限防单任务无界膨胀。
        progress.phase = 'discovery'
        progress.phaseNote = '正在装载库内书籍…'
        await this.saveProgress(taskId, progress, stats)
        const LIBRARY_RESYNC_MAX = 5000
        const libBooks = await db.book.findMany({
          where: { sourceRuleId: cfg.task.ruleId, sourceUrl: { not: '' } },
          select: { sourceUrl: true },
          orderBy: { updatedAt: 'asc' },
          take: LIBRARY_RESYNC_MAX,
        })
        bookQueue = Array.from(new Set(libBooks.map((b) => b.sourceUrl).filter(Boolean)))
        if (libBooks.length >= LIBRARY_RESYNC_MAX) {
          await this.log(taskId, 'warn', `库内书籍超过单任务上限 ${LIBRARY_RESYNC_MAX} 本, 本轮只续采最早更新的 ${LIBRARY_RESYNC_MAX} 本, 其余请稍后再次一键续采`)
        }
        progress.discovered = bookQueue.length
        await this.saveProgress(taskId, progress, stats)
        await this.log(taskId, 'success', `续采队列就绪: 该来源库内共 ${bookQueue.length} 本书, 逐本增量补新`)
      } else if (cfg.task.mode === 'single') {
        let singleUrl = cfg.task.bookUrl
        // 对标关关 NovelSearchUrl: 单本模式只知书名(bookUrl 空)时, 用规则 search 段搜源站发现书籍URL
        // bookUrl 字段兼容书名输入 —— 无 http 前缀即视为书名发起搜索
        const looksLikeName = !!singleUrl && !/^https?:\/\//i.test(singleUrl)
        if ((!singleUrl || looksLikeName) && cfg.rule.search?.enabled && cfg.rule.search.urlTemplate) {
          const keyword = (singleUrl || '').trim()
          if (keyword) {
            const sr = cfg.rule.search
            // POST 表单搜索(aaawz api-search 实测: POST multipart/form-data, 裸 fetch 被
            // TLS 指纹拦 → 引擎 curl/浏览器升级链兜底): 关键词经 bodyFields 提交,
            // {keyword} 占位符替换为书名【原文】(FormData 自行编码, 不预 encodeURIComponent);
            // GET 沿用现行 urlTemplate {keyword} 替换语义(encodeURIComponent), 零回归
            const isPost = sr.method === 'POST' && !!sr.bodyFields && Object.keys(sr.bodyFields).length > 0
            const searchUrl = isPost
              ? sr.urlTemplate
              : sr.urlTemplate.replace('{keyword}', encodeURIComponent(keyword))
            const httpForm = isPost
              ? Object.fromEntries(Object.entries(sr.bodyFields!).map(([k, v]) => [k, v.replace('{keyword}', keyword)]))
              : undefined
            await this.log(taskId, 'info', `单本模式按书名搜索源站(${isPost ? 'POST表单' : 'GET'}): ${keyword} → ${searchUrl.slice(0, 120)}`)
            try {
              const sres = await fetchPage(searchUrl, {
                ...buildFetch(cfg.rule, cfg.fetchOverride, taskId),
                ...(httpForm ? { httpMethod: 'POST' as const, httpForm } : {}),
              })
              if (!sres.blocked && sres.html) {
                // aaawz 类 JSON API 站: resultSelector 定位结果数组(data.books),
                // resultFields 辅助字段(tid/siteid)供 resultUrl const 模板 {tid} 引用
                // (parseList 两阶段提取: 先非const字段, 再const模板合成书籍URL)
                const parsedSearch = parseList(sres.html, searchUrl, {
                  enabled: true,
                  ...(sr.resultSelector ? { itemSelector: sr.resultSelector } : {}),
                  fields: {
                    ...(sr.resultFields || {}),
                    url: sr.resultUrl,
                    ...(sr.resultTitle ? { title: sr.resultTitle } : {}),
                  },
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
          // blq-b 修复: 任务表单的列表页URL(task.listUrl, UI 强制填写"含{page}")此前从未
          // 被消费 —— runner 只读 rule.list.urlTemplate, 用户按分类页(kongbu)填写的任务
          // 实际抓的是规则模板 URL(站方改版后 404, "列表页 P1 抓取失败"的真实根因)。
          // 任务 listUrl 非空时优先使用(与单本模式 bookUrl 同语义), 空串回退规则模板。
          // 占位符双重形态: 任务创建链 httpUrl() 用 new URL().toString() 归一化会把
          // {page} 百分号编码成 %7Bpage%7D 存储, 两种形态都要能替换(仅解码精确的
          // 编码占位符形态, 不动 URL 里其它合法 %7B 编码字符)
          const url = (cfg.task.listUrl || listRule.urlTemplate || '')
            .replace(/%7Boffset(?:%3A|:)(\d+)%7D/gi, (_, n: string) => String((p - 1) * Math.max(1, parseInt(n, 10) || 1)))
            .replace(/\{offset:(\d+)\}/g, (_, n: string) => String((p - 1) * Math.max(1, parseInt(n, 10) || 1)))
            .replace(/%7Bpage%7D/gi, String(p))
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
            // list.filter: 按 field=value 过滤列表项(多数据源分别采集, 如 aaawz 按 siteid 分子库)
            let filterSkipped = 0
            const filteredItems = listRule.filter
              ? parsed.items.filter((i) => {
                  const fv = String(i.fields[listRule.filter!.field] ?? '').trim()
                  const want = listRule.filter!.value
                  const mode = listRule.filter!.mode || 'include'
                  if (mode === 'in') {
                    const inList = want.split(',').map((s) => s.trim()).filter(Boolean)
                    return inList.includes(fv)
                  }
                  if (mode === 'exclude') {
                    if (fv === want) { filterSkipped++; return false }
                    return true
                  }
                  // include
                  if (fv !== want) { filterSkipped++; return false }
                  return true
                })
              : parsed.items
            if (listRule.filter && (filterSkipped > 0 || filteredItems.length > 0)) {
              await this.log(taskId, 'info', `列表过滤[${listRule.filter.field}=${listRule.filter.value}]: ${parsed.items.length}→${filteredItems.length}本 (过滤${filterSkipped}本)`)
            }
            const pageUrls = filteredItems.map((i) => i.fields.url || i.fields.bookUrl).filter(Boolean)
            urls.push(...pageUrls)
            for (const it of filteredItems) {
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
      // 两阶段并行采集(借鉴关关"多任务并行 + 单任务串行"模型):
      //   Phase A: 列表书籍批量并行抓元信息(名称/作者/类别/状态/简介/封图) + 目录页, 入库 book+chapter 行
      //   Phase B: 跨书合并 pool 并行抓正文(per-book remaining 归零触发 finalizeBook 收尾)
      // HostGate 按站限流天然跨书共享(同站排队/跨站并行); 任务级 cookieJar(scope=taskId)零回归.
      // 单本模式 manifests.length=1, 退化为一本书的 Phase A→Phase B 顺序(等价原单本路径).
      if (!cfg) return
      const manifests = await this.runMetaPool(taskId, bookQueue, listFields, rt, myEpoch, progress, stats, cfg)
      // Phase B: 正文跨书并行
      if (!rt.stopped && !isStale() && manifests.length > 0) {
        // 重读最新配置(在线调参: Phase B 用最新 thread/interval)
        cfg = await this.loadConfig(taskId)
        if (cfg) {
          await this.runBooksParallel(taskId, manifests, rt, myEpoch, progress, stats, cfg.threads, cfg.interval)
        }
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
      // aaawz 类纯 JSON API 站业务错误体(HTTP 200 + {"error":"…"}): 形似成功实为失败
      // (tid/siteid 不匹配/源站瞬时故障), 按失败计账让 hostGate 连败降额链可见,
      // 防止错误响应被当成功喂入解析器后继续原速硬敲
      const apiErrBody = !res.blocked && isApiErrorBody(parseJsonBody(res.html))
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
      } else if (apiErrBody) {
        const ev = reportHostFailure(url)
        if (ev) await this.log(taskId, 'info', `同站连续失败${ev.failStreak}次, 并发上限降至${ev.newLimit} (${ev.host})`)
      } else {
        // 迁入层: 升档事件由 hostgate 返回(同 host 跨书/跨轮共享, 每档仅报一次)
        const spd = reportHostSuccess(url)
        if (spd) {
          await this.log(taskId, 'info', `⚡ 同站自适应加速(共享档位): 间隔 ×${spd.multiplier} (档位 ${spd.level}) [${spd.host}]`)
        }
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

  // ================== Phase A: 元信息+目录并行池 ==================
  /**
   * Phase A —— 列表书籍批量并行抓取书籍页(名称/作者/类别/状态/简介/封图) + 目录页,
   * 入库 book + chapter 行(含 idx 重排), 产出 BookManifest[] 供 Phase B 正文并行消费.
   * 并发度钳 6(hh-a: 原 4; 元信息+目录请求量少(每书2请求), HostGate 按站限流保护同站;
   * 跨站天然并行 —— 钳制只影响同时处理的书籍数, 提到 6 缩短 Phase A 尾延迟).
   * 借鉴关关多任务并行模型: 任务间强隔离(scope=taskId cookieJar) + 单本内串行(book→toc 顺序).
   */
  private async runMetaPool(
    taskId: string,
    bookQueue: string[],
    listFields: Map<string, { name?: string; author?: string; intro?: string; category?: string }>,
    rt: TaskRuntime,
    myEpoch: number,
    progress: TaskProgress,
    stats: TaskStats,
    cfg: { rule: RuleConfig; fetchOverride: Partial<FetchConfig>; task: any; threads: () => number; interval: () => number },
  ): Promise<BookManifest[]> {
    const concurrency = Math.max(1, Math.min(cfg.threads(), 6))
    const manifests: BookManifest[] = []
    progress.phase = 'meta'
    progress.metaDone = 0
    progress.metaTotal = bookQueue.length
    progress.phaseNote = `元信息+目录并行 (${concurrency} 并发)`
    await this.saveProgress(taskId, progress, stats)
    await this.log(taskId, 'info', `Phase A 元信息+目录并行: ${bookQueue.length} 本书 (${concurrency} 并发, HostGate 按站限流)`)

    const queue = [...bookQueue]
    let idx = 0
    const workers: Promise<void>[] = []
    for (let w = 0; w < concurrency; w++) {
      workers.push((async () => {
        while (queue.length > 0) {
          if (rt.stopped || rt.epoch !== myEpoch) break
          while (rt.paused && !rt.stopped && rt.epoch === myEpoch) await sleep(600)
          if (rt.stopped || rt.epoch !== myEpoch) break
          const bookUrl = queue.shift()
          if (!bookUrl) break
          const myIdx = idx++
          try {
            // 每本书重读配置(支持在线调整)
            const liveCfg = await this.loadConfig(taskId)
            if (!liveCfg) break
            progress.currentBook = bookUrl
            progress.phaseNote = `元信息+目录 (${myIdx + 1}/${bookQueue.length})`
            await this.saveProgress(taskId, progress, stats)
            const r = await this.collectBookMeta(
              taskId, bookUrl, liveCfg.rule, liveCfg.fetchOverride, liveCfg.task,
              rt, myEpoch, stats, liveCfg.threads, liveCfg.interval, listFields.get(bookUrl)
            )
            if (r === 'stopped') break
            if (r !== 'blocked' && r !== 'empty-toc' && r !== 'skipped') {
              manifests.push(r)
            }
          } catch (e: any) {
            if (rt.epoch !== myEpoch) {
              // 漂移: 吞异常, 进度权归新循环
            } else if (e?.isCircuitBreak) {
              throw e
            } else if (e?.isFetchTimeout) {
              stats.errors++
              await this.log(taskId, 'error', `书籍抓取超时(源站在 timeout 内未响应, 书籍保持未完成): ${bookUrl.slice(0, 120)}`)
            } else if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') {
              // 中止不计失败(控制信号非源站故障)
            } else if (e?.name === 'HostGateTimeout') {
              await this.log(taskId, 'warn', `书籍采集等待同站并发闸门超时(host:${hostGateKeyOf(bookUrl) || '未知'}): ${bookUrl}; 稍后增量重试可恢复`)
            } else {
              stats.errors++
              await this.log(taskId, 'error', `书籍元信息采集失败 ${bookUrl}: ${e?.message}`)
            }
          } finally {
            progress.metaDone++
            await this.saveProgress(taskId, progress, stats)
          }
        }
      })())
    }
    await Promise.all(workers)
    await this.log(taskId, 'success', `Phase A 完成: ${manifests.length}/${bookQueue.length} 本书元信息+目录就绪`)
    return manifests
  }

  // ================== Phase A: 单本书元信息+目录采集 ==================
  /**
   * Phase A worker —— 抓书籍页(名称/作者/类别/状态/简介/封图) + 目录页, 入库 book + chapter 行
   * (含 A/B/C/D idx 重排 + 增量优先非 ok 章), 产出 BookManifest 供 Phase B 正文并行消费.
   * 返回: BookManifest | 'stopped' | 'blocked' | 'empty-toc' | 'skipped'
   */
  private async collectBookMeta(
    taskId: string,
    bookUrl: string,
    rule: RuleConfig,
    fetchOverride: Partial<FetchConfig>,
    taskCfg: { id: string; ruleId: string; recrawlMode: string; storageMode: string; smartCategory: boolean; smartComplete: boolean; autoSuggest: boolean },
    rt: TaskRuntime,
    myEpoch: number,
    stats: TaskStats,
    nextThreads: () => number,
    nextInterval: () => number,
    listFields?: { name?: string; author?: string; intro?: string; category?: string }
  ): Promise<BookManifest | 'stopped' | 'blocked' | 'empty-toc' | 'skipped'> {
    const waitIfPaused = async () => {
      while (rt.paused && !rt.stopped && rt.epoch === myEpoch) await sleep(600)
    }

    // ---------- 1. 书籍信息页 ----------
    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'
    // aaawz 类站点封锁窗口秒级翻转(实测同 URL 交替返回 数据/{"error":"1"}/TLS 断连,
    // 窗口周期 30-60s): fetchPage 内 6 次传输重试挤在同一窗口全灭 —— 书籍页按 30s 间隔
    // 跨窗口重试(最多 3 轮 ≈ 90s), 命中放行窗口即恢复; 用尽仍失败才按既有错误分支处理
    let bookRes: FetchResult | null = null
    let bookFetchErr: unknown = null
    for (let bookAttempt = 1; bookAttempt <= 3; bookAttempt++) {
      try {
        bookRes = await this.gateFetch(taskId, bookUrl, { ...buildFetch(rule, fetchOverride, taskId) }, { minGapMs: nextInterval() })
        bookFetchErr = null
      } catch (e) {
        bookFetchErr = e
        bookRes = null
      }
      // API 业务错误体(裸 {"error":…})视为本轮失败 → 跨窗口重试; 真实数据(即便自带
      // error 标志字段)/挑战壳跳出
      const isApiErr = bookRes ? isApiErrorBody(parseJsonBody(bookRes.html)) : false
      if (bookRes && !isApiErr) break
      if (bookAttempt < 3) {
        await this.log(taskId, 'info', `书籍页第${bookAttempt}轮未取到数据(${bookRes
          ? `API业务错误"${String((parseJsonBody(bookRes.html) as { error?: unknown } | undefined)?.error).slice(0, 30)}"`
          : String((bookFetchErr as any)?.message || bookFetchErr).slice(0, 60)}), 30s 后跨窗口重试`)
        await sleep(30_000)
        await waitIfPaused()
        if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'
      }
    }
    if (!bookRes) {
      stats.errors++
      await this.log(taskId, 'error', `书籍页抓取失败(3轮跨窗口重试用尽): ${bookUrl}`)
      return 'blocked'
    }
    const bookBlocked = bookRes.blocked && parseJsonBody(bookRes.html) === undefined
    // aaawz 类纯 JSON API 站的业务错误嗅探: HTTP 200 + {"error":"获取数据失败"} 形态
    // (tid/siteid 不匹配/源站瞬时故障), parseJsonBody 命中合法 JSON → blocked 判定放行,
    // parseBook 全字段落空 → 误走"无封面图, 过滤跳过"分支(修前实例: bookUrl siteid 写死
    // 17, 其它子库书籍全部误报无封面)。命中即明确报错并按拦截计数(不计成功, hostGate
    // 连败降额链可见), 与"真无封面"区分
    const apiErrHtml = parseJsonBody(bookRes.html)
    const apiBusinessError = isApiErrorBody(apiErrHtml)
    if (bookBlocked || apiBusinessError) {
      const errVal = (apiErrHtml as { error?: unknown } | undefined)?.error
      stats.errors++
      await this.log(taskId, 'error', apiBusinessError
        ? `API 业务错误"${String(errVal).slice(0, 50)}", 跳过本书(疑 tid/siteid 不匹配或源站限流): ${bookUrl}`
        : `书籍页疑似被拦截(验证码/JS挑战), 跳过本书: ${bookUrl}`)
      return 'blocked'
    }
    await this.log(taskId, 'info', `书籍页: ${bookUrl} (引擎:${bookRes.engine}, ${bookRes.html.length}字节)`)
    const parsed = parseBook(bookRes.html, bookUrl, rule.book)
    // 字体反爬还原(对标 aaawz.cc 字形交换): fontMap 只用于字符码字段(api-chapterlist
    // title / api-chapter content), 不用于 book 字段 —— aaawz 的 api-info 返回的
    // articlename/author/intro 已是正确中文(lz-string 解码后无需 fontMap), 强制应用
    // fontMap 会把正确中文错误转换(如"十日终焉"→"馕穿秀翟")。fontMapCfg 在 toc/content
    // 清洗时按需应用(tocItems.title / cleanContentHtml 出口)
    const fontMapCfg = rule.clean as { fontMapFile?: string } | undefined
    const adPats = rule.clean?.adPatterns
    const rawBookName = cleanTextField(parsed.name, 120, adPats) || cleanTextField(listFields?.name, 120, adPats)
      || new URL(bookUrl).pathname.slice(1, 30) || '未知书名'
    // 反 SEO 长尾词: 站点为 SEO 把同一本书用"真实书名+长尾词"变体重复生成多本
    // (全文阅读/最新章节/笔趣阁/txt下载...), 清洗末尾后缀恢复真实书名, 入库用真实书名
    const bookName = cleanSeoBookName(rawBookName)
    if (bookName !== rawBookName) {
      await this.log(taskId, 'info', `书名清洗(反SEO): 《${rawBookName}》→《${bookName}》`)
    }
    const intro = cleanIntro(parsed.intro, 2000, adPats) || cleanIntro(listFields?.intro || '', 2000, adPats)
    const author = cleanTextField(parsed.author, 60, adPats) || cleanTextField(listFields?.author, 60, adPats) || '佚名'

    // 鉴黄守卫(对标关关 FilterNovel 扩展): 书名+简介检测非法色情内容, 命中即拒绝采集跳过。
    // 默认关闭 —— 仅当 rule.clean.contentGuard.enabled === true 时显式开启(用户指令:
    // 误杀代价高于漏拦, 且关键词表对正规言情/都市文易误伤); 开启后命中硬关键词/组合模式/
    // 软词阈值任一即 block, 整本书不入库(不创建 Book 行), 任务统计计 skipped
    const guardCfg = (rule.clean as any)?.contentGuard as ContentGuardConfig | undefined
    if (guardCfg?.enabled === true) {
      const verdict = detectIllegalBook(bookName, intro, guardCfg)
      if (verdict.blocked) {
        stats.skipped = (stats.skipped || 0) + 1
        await this.log(taskId, 'warn', `鉴黄拦截: 《${bookName}》${verdict.reason}, 拒绝采集跳过`)
        return 'skipped'
      }
    }

    // 书级过滤(对标关关 FilterNovel + FilterFinish)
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
    // 无封面图过滤: SEO 站常把同一本书用长尾词变体重复生成, 变体往往无封面或用占位图;
    // 凡是没有具体封图的一律不采集(用户需求: 辨别同一本书只采有真实封面的版本)
    const coverRaw = String(parsed.cover || '').trim()
    if (!coverRaw) {
      await this.log(taskId, 'info', `无封面图, 过滤跳过: 《${rawBookName}》`)
      return 'skipped'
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
      const cat = await db.category.upsert({ where: { name: categoryName }, create: { name: categoryName }, update: {} })
      categoryId = cat.id
    }

    // 智能完结初判
    let detectedStatus: 'completed' | 'ongoing' | 'unknown' = 'unknown'
    if (taskCfg.smartComplete) {
      const det = smartCompleteDetect({ statusField: parsed.status, intro, bookName, latestChapterTitle: parsed.latestChapter })
      detectedStatus = det.status
      await this.log(taskId, 'info', `智能完结初判: ${det.status}(${det.reason})`)
    }

    // ---------- 2. 建库/更新书籍(封面 fire-and-forget) ----------
    // 同书检测(三层):
    //   ① titleKey 去噪归一匹配(主) —— 去标点/书名号/SEO后缀/全半角/繁简后书名+作者相同
    //      → 同书变体(《X》全文阅读 / X(新) / X·精校 → 同一 titleKey), 只采一本
    //   ② sourceUrl 相同=同一URL更新; name+author 相同=同书不同URL(SEO长尾词变体)
    //   ③ 简介指纹兜底 —— 书名完全变形(人物名替换/前缀替换)但简介相同
    const titleKey = computeTitleKey(bookName, author)
    const existing = await db.book.findFirst({
      where: {
        OR: [
          ...(titleKey ? [{ titleKey }] : []),
          { sourceUrl: bookUrl },
          { name: bookName, author },
          { name: rawBookName, author },
        ],
      },
    })
    // 变体去重: existing 存在且 sourceUrl 不同 → 同一本书的不同书名/URL变体(站点SEO重复生成)
    // 只采一本: 跳过当前变体; 若已入库书名是噪声变体(长尾词/括号注释), 更新为真实书名+补 titleKey
    if (existing && existing.sourceUrl !== bookUrl) {
      const existingReal = cleanSeoBookName(existing.name)
      if (existingReal !== existing.name && existingReal === bookName) {
        // 已入库书名是长尾词变体, 更新为真实书名 + titleKey
        await db.book.update({ where: { id: existing.id }, data: { name: bookName, ...(titleKey ? { titleKey } : {}) } }).catch(() => {})
        await this.log(taskId, 'info', `同书去重(SEO): 更新书名《${existing.name}》→《${bookName}》(去长尾词后缀)`)
      } else if (!existing.titleKey && titleKey) {
        // 已入库书无 titleKey(历史数据), 补写以便后续去重命中
        await db.book.update({ where: { id: existing.id }, data: { titleKey } }).catch(() => {})
      }
      await this.log(taskId, 'info', `同书去重(变体): 跳过《${rawBookName}》(同《${existing.name}》同作者${author}, titleKey/url/name 命中)`)
      return 'skipped'
    }
    // 简介指纹去重(变体终极兜底): 站点把同一本书用书名变形(前缀替换/人物名后缀/
    // 纯人物名)重复生成多本, 书名完全不同但简介相同。cleanSeoBookName/titleKey 只做字符级
    // 归一, 无法处理"大佬十代单传我为他一胎生四宝" vs "一胎四宝薄宴沉唐暖宁" vs "薄宴沉唐暖宁"
    // 这类语义变形。用简介前150字(去空白)指纹匹配同作者已入库的书, 命中即跳过只采一本。
    if (!existing && intro) {
      const introFp = intro.replace(/\s/g, '').slice(0, 150)
      if (introFp.length > 20) {
        const candidates = await db.book.findMany({
          where: { author, sourceUrl: { not: bookUrl } },
          select: { id: true, name: true, intro: true },
          take: 60,
        })
        for (const c of candidates) {
          const cFp = (c.intro || '').replace(/\s/g, '').slice(0, 150)
          if (cFp.length > 20 && cFp === introFp) {
            await this.log(taskId, 'info', `同书去重(简介): 跳过SEO变形变体《${rawBookName}》(同《${c.name}》简介相同, 同作者${author})`)
            return 'skipped'
          }
        }
      }
    }
    let bookId: string
    // latestChapter 预填(源站字段): finalizeBook 全量完成后才回写真实末章, 期间
    // 书籍卡片"最新章节"空窗(1496 章长跑可能数小时)。源站 lastchapter 字段
    // (aaawz api-info 实测明文中文)先行占位, finalizeBook 落库时以实采末章覆盖;
    // book 字段不经 fontMap(与 articlename/intro 同口径, 见上方字体还原注释)
    const prefillLatest = cleanTextField(parsed.latestChapter, 100, adPats) || ''
    const bookData = {
      name: bookName, author, categoryId, intro, status: detectedStatus,
      ...(titleKey ? { titleKey } : {}),
      ...(prefillLatest ? { latestChapter: prefillLatest } : {}),
      sourceUrl: bookUrl, sourceRuleId: taskCfg.ruleId, storageMode: taskCfg.storageMode, collectedAt: new Date(),
    }
    if (existing) {
      if (taskCfg.recrawlMode === 'full') {
        await db.chapter.deleteMany({ where: { bookId: existing.id } })
        if (existing.storageMode === 'txt') await deleteBookTxt(existing.id)
        await db.book.update({ where: { id: existing.id }, data: { ...bookData, cover: '', wordCount: 0, latestChapter: '' } })
        await this.log(taskId, 'warn', `完全覆盖重采集: 清除《${existing.name}》旧数据`)
      } else {
        const upd: { name: string; author: string; categoryId: string | null; intro: string; status?: 'completed' | 'ongoing' | 'unknown'; sourceUrl: string; sourceRuleId: string; storageMode: string; collectedAt: Date; titleKey?: string; latestChapter?: string } = { ...bookData }
        if (detectedStatus !== 'unknown') {
          upd.status = detectedStatus
        } else {
          delete upd.status
        }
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

    if (parsed.cover) {
      this.downloadCoverInBackground(taskId, bookId, parsed.cover, rule, fetchOverride, stats, rt, myEpoch).catch(() => {})
    }

    // ---------- 3. 目录页(预留分页 + 乱序重排 + 去重) ----------
    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'
    const fetchCfgBase = buildFetch(rule, fetchOverride, taskId)
    const fetchCfg: Partial<FetchConfig> = fetchCfgBase.refererChain
      ? { ...fetchCfgBase, refererUrl: bookUrl }
      : fetchCfgBase
    const pageFetchGated = (u: string, prevUrl?: string) =>
      this.gateFetch(
        taskId, u,
        fetchCfgBase.refererChain && prevUrl ? { ...fetchCfg, refererUrl: prevUrl } : fetchCfg,
        { minGapMs: nextInterval() }
      )
    const tocFetchCfg: Partial<FetchConfig> = { ...fetchCfg, pageFetch: pageFetchGated }
    const contentFetchCfg: Partial<FetchConfig> = { ...fetchCfg, pageFetch: pageFetchGated }

    const extractToc = async (html: string, baseUrl: string): Promise<{ items: TocItem[]; pages: number; tocUrl: string }> => {
      // aaawz 类源站: toc API 响应(JSON)携带 font:{family,url}(字形交换反爬字体,
      // 随会话轮换) —— 提取后由 ensureFontMap 动态生成映射表(静态表跨会话必失效)
      const sniffFontUrl = async (rawHtml: string, base: string): Promise<string | ''> => {
        try {
          const j = parseJsonBody(rawHtml) as { font?: { url?: string } } | undefined
          const u = j?.font?.url
          if (typeof u === 'string' && u.length > 0) return absolutize(u, base) || ''
        } catch { /* 非 JSON 响应/无 font 字段 */ }
        return ''
      }
      if (rule.toc.tocLink?.expression) {
        try {
          const { extractField, urlVars } = await import('./parser')
          const ch = await import('cheerio')
          const $ = ch.load(html)
          const link = extractField(html, $, null, null, rule.toc.tocLink, { vars: urlVars(baseUrl) })
          const abs = absolutize(link, baseUrl)
          if (abs && /^https?:\/\//.test(abs) && abs !== baseUrl) {
            // 目录页跨窗口重试: 封锁窗口秒级翻转, 原一次性重试(800ms)挤在同一窗口无效 ——
            // 3 轮 × 20s 间隔(与书籍页 30s 同策略, 略短: 目录请求更轻), 全灭才落回书籍页兜底
            let page: Awaited<ReturnType<typeof fetchPage>> | null = null
            let tocFetchErr: unknown = null
            for (let tocAttempt = 1; tocAttempt <= 3; tocAttempt++) {
              try {
                page = await this.gateFetch(taskId, abs, fetchCfg, { minGapMs: nextInterval() })
                tocFetchErr = null
              } catch (e) {
                tocFetchErr = e
                page = null
              }
              // API 业务错误体同样视为本轮失败(目录 URL 也会被限流窗口拒绝)
              const tIsApiErr = page ? isApiErrorBody(parseJsonBody(page.html)) : false
              if (page && !tIsApiErr) break
              if (tocAttempt < 3) {
                await this.log(taskId, 'info', `目录页第${tocAttempt}轮未取到数据(${page
                  ? `API业务错误"${String((parseJsonBody(page.html) as { error?: unknown } | undefined)?.error).slice(0, 30)}"`
                  : String((tocFetchErr as any)?.message || tocFetchErr).slice(0, 60)}), 20s 后跨窗口重试`)
                await sleep(20_000)
                await waitIfPaused()
                if (rt.stopped || rt.epoch !== myEpoch) return { items: [], pages: 0, tocUrl: baseUrl }
              }
            }
            if (!page) {
              await this.log(taskId, 'warn', `目录页抓取失败(3轮跨窗口重试用尽): ${String((tocFetchErr as any)?.message || tocFetchErr).slice(0, 80)}`)
            } else {
              await this.log(taskId, 'info', `目录页(tocLink): ${abs} (${page.html.length}字节)`)
              detectedFontUrl = await sniffFontUrl(page.html, abs)
              const r1 = await parseToc(abs, page.html, rule.toc, tocFetchCfg)
              if (r1.items.length) return { items: r1.items, pages: r1.pages, tocUrl: abs }
            }
          }
        } catch (e: any) {
          await this.log(taskId, 'warn', `tocLink 解析失败: ${e?.message?.slice(0, 80)}`)
        }
      }
      const r2 = await parseToc(baseUrl, html, rule.toc, tocFetchCfg, async (page, found) => {
        if (page % 5 === 0) await this.log(taskId, 'info', `目录解析中… 第${page}页 已发现${found}章`)
      })
      if (r2.items.length) {
        if (!detectedFontUrl) detectedFontUrl = await sniffFontUrl(html, baseUrl)
        return { items: r2.items, pages: r2.pages, tocUrl: baseUrl }
      }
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
          const page = await this.gateFetch(taskId, abs, fetchCfg, { minGapMs: nextInterval() })
          await this.log(taskId, 'info', `目录链接自动嗅探: ${abs}`)
          const r3 = await parseToc(abs, page.html, rule.toc, tocFetchCfg)
          return { items: r3.items, pages: r3.pages, tocUrl: abs }
        }
      } catch (e: any) {
        await this.log(taskId, 'warn', `目录嗅探失败: ${e?.message?.slice(0, 80)}`)
      }
      return { items: r2.items, pages: r2.pages, tocUrl: baseUrl }
    }

    let detectedFontUrl = '' // aaawz 类源站 toc API 响应携带的字体 URL(font.url, 随会话轮换)
    let fontMapData: Map<number, number> | undefined
    // 字体反爬还原: 章节标题同样是字符码(如"艰1焦 脉屠"实际"第1章 空屋")
    // 动态映射表(按 toc 响应 font.url 现场生成)优先于静态 fontMapFile —— aaawz 字体
    // 随会话轮换, 静态表跨会话必然全错(实测旧表把"衤"→"鹪"而非"第")
    const tocRes = await extractToc(bookRes.html, bookUrl)
    if (fontMapCfg?.fontMapFile) {
      if (detectedFontUrl) {
        try {
          fontMapData = await ensureFontMap(detectedFontUrl, (msg) => void this.log(taskId, 'info', msg))
        } catch (e: any) {
          await this.log(taskId, 'warn', `动态字体映射生成失败, 回退静态表: ${e?.message?.slice(0, 100)}`)
        }
      } else {
        await this.log(taskId, 'warn', 'toc 响应未携带 font.url, 使用静态映射表(若源站字体已轮换可能失准)')
      }
    }
    /** 目录标题解码(字体映射 + "第N章"模式后处理); 未配置 fontMapFile 时原样返回 */
    const decodeTocTitles = (items: TocItem[]): TocItem[] => {
      if (!fontMapCfg?.fontMapFile) return items
      const mapCfg = fontMapData ? { ...fontMapCfg, fontMapData } : fontMapCfg
      for (const item of items) item.title = applyFontMap(item.title, mapCfg)
      // 标题模式后处理: aaawz 全部标题为"第N章 xxx"模式, 映射表对动态字符替换的
      // 部分字符(约3%)位图对比匹配错误(如"娱"→"辱"而非"第"), 用高频结构模式兜底:
      // 数字前单CJK字符→"第", 数字后(允许空格)单CJK字符→"章"(幂等: 已是"第N章"不变)
      for (const item of items) {
        item.title = item.title.replace(/^([\u4E00-\u9FFF])\s*(\d+)\s*([\u4E00-\u9FFF])\s*/, '第$2章 ')
      }
      return items
    }
    // 乱序重排必须在标题解码之后 —— aaawz 类源站 toc API 按"最新章在前"返回, 解码前
    // 标题全是字符码, extractChapterNo 整体提号失败 → 退化为 locale 比较, 原序被保留,
    // 入库 idx=1 落在大结局(实测《万相之王》idx=1 为"第一千八百三十七章 大结局", 目录/开始
    // 阅读/上一章下一章全部倒置)。解码后章号可提, 按章号升序即正序(第一章 idx=1)。
    let tocItems = reorderToc(decodeTocTitles(tocRes.items))
    await this.log(taskId, 'success', `目录解析完成: ${tocItems.length} 章(含翻页${tocRes.pages}页, 乱序重排+去重后)`)

    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'

    const httpTocCount = tocItems.length
    if (httpTocCount < 5 && (await checkBrowser())) {
      await this.log(taskId, 'warn', `目录仅${httpTocCount}章(疑似AJAX异步加载/瞬时拦截), 浏览器渲染重取书籍页…`)
      try {
        const bPage = await this.gateFetch(taskId, bookUrl, { ...fetchCfg, engine: 'browser', waitMs: Math.max(fetchCfg.waitMs || 0, 2500) }, { minGapMs: nextInterval() })
        const bToc = await extractToc(bPage.html, bookUrl)
        if (bToc.items.length > httpTocCount) {
          // 浏览器渲染 DOM 仍是字符码文本(靠自定义字体视觉还原), 同样先解码再重排
          tocItems = reorderToc(decodeTocTitles(bToc.items))
          tocRes.tocUrl = bToc.tocUrl
          await this.log(taskId, 'success', `浏览器渲染目录解析完成: ${tocItems.length} 章(此前仅${httpTocCount}章)`)
        }
      } catch (e: any) {
        await this.log(taskId, 'warn', `浏览器目录重取失败: ${e?.message?.slice(0, 100)}`)
      }
    }
    await waitIfPaused()
    if (rt.stopped || rt.epoch !== myEpoch) return 'stopped'

    if (fetchCfgBase.refererChain && tocRes.tocUrl && tocRes.tocUrl !== bookUrl) {
      fetchCfg.refererUrl = tocRes.tocUrl
    }

    if (tocItems.length === 0) {
      await this.log(taskId, 'error', `《${bookName}》目录为空, 跳过正文采集`)
      return 'empty-toc'
    }

    if (taskCfg.smartComplete && detectedStatus === 'unknown') {
      const det = smartCompleteDetect({ lastChapterTitle: tocItems[tocItems.length - 1]?.title, latestChapterTitle: parsed.latestChapter, bookName })
      if (det.status !== 'unknown') {
        detectedStatus = det.status
        await db.book.update({ where: { id: bookId }, data: { status: detectedStatus } })
        await this.log(taskId, 'info', `智能完结终判: ${det.status}(${det.reason})`)
      }
    }

    // ---------- 4. 章节入库(idx 重排 A/B/C/D + 增量优先非 ok 章) ----------
    const isFull = taskCfg.recrawlMode === 'full'
    // existChapters 完整快照: idx 重排(A/B/C/D)依赖完整 existChapters, take 截断会导致
    // creates 的 idx 与未取回的存量行冲突(@@unique([bookId, idx]) P2002)。原 take:5000 在
    // 单本串行下多数书够用, 但两阶段并行后遇到大书(7000+章)即暴露。改 take:100000 覆盖
    // 绝大多数书(select 不含 content, 10万行 ~20MB, 单次可接受); 超大书仍需流式分块(后续优化).
    const existChapters = await db.chapter.findMany({
      where: { bookId },
      select: { id: true, url: true, title: true, fetched: true, idx: true, volume: true, contentStatus: true, sourceRuleId: true },
      take: 100000,
    })
    const existUrlMap = new Map<string, typeof existChapters[number]>(existChapters.filter((c) => c.url).map((c) => [c.url, c] as const))
    const existTitleMap = new Map<string, typeof existChapters[number]>(existChapters.map((c) => [c.title, c] as const))

    const queue: { chId?: string; title: string; url: string; volume: string; idx: number }[] = []
    const creates: { title: string; url: string; volume: string; idx: number }[] = []
    const createUrls = new Set<string>()
    const moves: { id: string; to: number }[] = []
    const volumeBackfill: { id: string; volume: string }[] = []
    const filterTitles: string[] = (rule.clean as any)?.filterChapterTitles || []
    const maxChapters: number = (rule.clean as any)?.maxChapters || 0
    let filteredChapters = 0
    for (let i = 0; i < tocItems.length; i++) {
      if (maxChapters > 0 && i >= maxChapters) break
      const item = tocItems[i]
      const title = cleanChapterTitle(item.title, bookName, adPats)
      const url = item.url
      if (filterTitles.length > 0 && title) {
        const hit = filterTitles.some((f) => f && title.includes(f))
        if (hit) { filteredChapters++; continue }
      }
      const volume = cleanTextField(item.volume, 120, adPats)
      const old = url ? existUrlMap.get(url) : existTitleMap.get(title)
      if (isFull || !old) {
        const q = { title, url, volume, idx: i + 1 }
        queue.push(q)
        if (url && !createUrls.has(url)) {
          creates.push(q)
          createUrls.add(url)
        }
      } else if (old.idx !== i + 1) {
        moves.push({ id: old.id, to: i + 1 })
        if (volume && !old.volume) volumeBackfill.push({ id: old.id, volume })
      } else if (volume && !old.volume) {
        volumeBackfill.push({ id: old.id, volume })
      }
    }
    // 阶段A: 冲突旧章 → 负数临时位
    const minExistIdx = existChapters.reduce((mn, c) => Math.min(mn, c.idx), 0)
    const tempBase = minExistIdx - moves.length - 1
    for (let mi = 0; mi < moves.length; mi++) {
      await db.chapter.update({ where: { id: moves[mi].id }, data: { idx: tempBase + mi } }).catch(() => {})
    }
    // 阶段B: 陈旧章挪尾
    const movedIds = new Set(moves.map((m) => m.id))
    const newTargetIdx = new Set(creates.map((c) => c.idx))
    for (const m of moves) newTargetIdx.add(m.to)
    const tailMoves = new Map<string, number>()
    let tailIdx = Math.max(tocItems.length, existChapters.reduce((mx, c) => Math.max(mx, c.idx), 0), 0)
    for (const c of existChapters) {
      if (movedIds.has(c.id)) continue
      if (newTargetIdx.has(c.idx) || c.idx < 0) {
        tailIdx += 1
        tailMoves.set(c.id, tailIdx)
        await db.chapter.update({ where: { id: c.id }, data: { idx: tailIdx } }).catch(() => {})
      }
    }
    // 阶段C: 新章批量建行
    const idMap = new Map<string, string>()
    if (creates.length > 0) {
      try {
        await db.chapter.createMany({
          // contentStatus='empty'(fetched=false 时内容为空, 非默认 'ok'): scanBookCompleteness
          // 查 contentStatus != 'ok' 能正确识别未采章节; 否则默认 'ok' 会漏查(仅靠 fetched=false 兜底)
          data: creates.map((q) => ({ bookId, idx: q.idx, title: q.title, url: q.url, volume: q.volume, storage: taskCfg.storageMode, fetched: false, contentStatus: 'empty' })),
        })
        stats.chaptersCreated += creates.length
        const urls = creates.map((q) => q.url).filter(Boolean)
        if (urls.length > 0) {
          const created = await db.chapter.findMany({ where: { bookId, url: { in: urls } }, select: { id: true, url: true } })
          for (const c of created) { if (c.url) idMap.set(c.url, c.id) }
        }
      } catch (e: any) {
        await this.log(taskId, 'warn', `批量建章失败, 降级逐章创建: ${e?.message?.slice(0, 80)}`)
        for (const q of creates) {
          try {
            const created = await db.chapter.create({ data: { bookId, idx: q.idx, title: q.title, url: q.url, volume: q.volume, storage: taskCfg.storageMode, fetched: false, contentStatus: 'empty' } })
            idMap.set(q.url, created.id)
            stats.chaptersCreated++
          } catch (e2: any) {
            // P2002(unique 冲突): 章节已存在(take 截断边界/并发竞态), 静默跳过不计 error;
            // 已存在的章节会在下方"增量优先非 ok 章回 queue"路径按 url/existTitleMap 匹配处理
            if (e2?.code === 'P2002') continue
            stats.errors++
            await this.log(taskId, 'error', `章节记录创建失败 ${q.title}: ${e2?.message?.slice(0, 80)}`)
          }
        }
      }
    }
    // 增量优先: 非 ok 章回 queue 重采(对标关关 checktxt), 但 blocked(鉴黄永久拦截)除外
    // truncated(短章节<minChapterTextLength)入重采队列 —— 源站后续可能补全内容, 增量覆盖
    if (!isFull) {
      const moveFinalIdx = new Map(moves.map((m) => [m.id, m.to]))
      const unfetched = existChapters.filter((c) =>
        !c.fetched || (c.contentStatus && c.contentStatus !== 'ok' && c.contentStatus !== 'blocked'))
      for (const c of unfetched) {
        if (c.url && !idMap.has(c.url)) {
          queue.push({ chId: c.id, title: c.title, url: c.url, volume: c.volume || '', idx: tailMoves.get(c.id) ?? moveFinalIdx.get(c.id) ?? c.idx })
          idMap.set(c.url, c.id)
        }
      }
    }
    // 阶段D: 旧章回填最终 idx
    for (const mv of moves) {
      await db.chapter.update({ where: { id: mv.id }, data: { idx: mv.to } }).catch(() => {})
    }
    for (const vb of volumeBackfill) {
      await db.chapter.update({ where: { id: vb.id }, data: { volume: vb.volume } }).catch(() => {})
    }
    // 队列按 idx 升序(源站缓存命中 + 日志可读)
    queue.sort((a, b) => a.idx - b.idx)
    // 新书"最新章优先"(采集策略优化): 新建书籍全量正文入库需小时级, 按原序头部先采,
    // 期间读者打开书籍页看到的全是空正文。重排为【尾部最新 N 章先行(升序) → 其余头部
    // (升序)】, 首批请求覆盖最近更新章节, 书籍几分钟内即可读; 历史章节按原序回填。
    // 仅对【新建】书生效(existing 为空): 增量轮次 queue 本来就只剩新章(尾部), 无需重排;
    // 队列需同时含头尾两段才重排(短书/仅剩尾部段时保持原序)
    if (!existing && queue.length > LATEST_FIRST_MIN_QUEUE) {
      const lastIdx = queue[queue.length - 1].idx
      const tailStart = lastIdx - LATEST_FIRST_COUNT
      const head = queue.filter((q) => q.idx <= tailStart)
      const tail = queue.filter((q) => q.idx > tailStart)
      if (head.length > 0 && tail.length > 0) {
        queue.length = 0
        queue.push(...tail, ...head)
        await this.log(taskId, 'info', `《${bookName}》最新章优先: 先采尾部 ${tail.length} 章(最近更新), 再回填前部 ${head.length} 章`)
      }
    }
    // 回填新章 chId: createMany 建行后 idMap 有 url->id, 但 queue 里新章的 chId 仍为 undefined;
    // crawlChapterTask 用 q.chId 决定走 update(有 chId) 还是 create(无 chId) 路径 —— 不回填会导致
    // 新章走 create 路径, createMany 因 idx 已存在 P2002 跳过, content 永远写不进去(fetched=false 永驻).
    // 原 crawlOneBook 用 idMap.get(q.url) 兜底, 重构后 idMap 不跨方法, 此处回填到 queue.
    for (const q of queue) {
      if (!q.chId && q.url) q.chId = idMap.get(q.url)
    }

    const errPattern = (rule.content as any)?.errPattern || ''

    const manifest: BookManifest = {
      bookId, bookName, bookUrl, tocItems, queue,
      fetchCfg, contentFetchCfg, errPattern,
      rule, taskCfg, listFields, adPats, detectedStatus,
      fontMap: fontMapData,
      contentHashCounts: new Map(), dupRing: [],
      placeholderSkipped: 0, filteredChapters,
      remaining: queue.length, chaptersDone: 0, finalized: false,
    }
    await this.log(taskId, 'success', `《${bookName}》元信息+目录就绪: ${tocItems.length}章目录, ${queue.length}章待采正文 (${isFull ? '完全覆盖' : '增量更新'})`)
    return manifest
  }

  // ================== Phase B: 单章正文采集 ==================
  /**
   * Phase B worker —— 从全局 pool 取单个章节任务, 抓正文+清洗+去重+push 到 shared pending buffer.
   * 无状态(per-book 去重状态在 manifest, 全局 pending/熔断在 shared), 跨书并行安全.
   * 返回 ChapterTaskResult 供 crawlBookContent 统计/熔断/per-book 跟踪.
   */
  private async crawlChapterTask(
    taskId: string,
    manifest: BookManifest,
    q: { chId?: string; title: string; url: string; volume: string; idx: number },
    interval: number,
    shared: SharedContentState,
    rt: TaskRuntime,
    myEpoch: number,
    stats: TaskStats,
  ): Promise<ChapterTaskResult> {
    const { fetchCfg, contentFetchCfg, rule, bookId, taskCfg, errPattern, adPats } = manifest
    void adPats
    try {
      if (!q.url) {
        stats.errors++
        await this.log(taskId, 'warn', `章节无有效链接, 跳过: ${q.title.slice(0, 60)}`)
        return 'no-url'
      }

      // SPA hash URL(如 aaawz #/read/...): HTTP 抓不到内容(SPA 无 SSR), 自动切 browser 引擎渲染
      // 其余章节 URL 保持规则 engine(http/curl/auto)。实现 per-chapter engine 适配:
      // list/book/toc 用 http(JSON API), content 用 browser(SPA 渲染) 同一规则内共存
      const isSpaHash = q.url.includes('#/')
      const chFetchCfg = isSpaHash ? { ...fetchCfg, engine: 'browser' as const } : fetchCfg
      const chContentCfg = isSpaHash ? { ...contentFetchCfg, engine: 'browser' as const } : contentFetchCfg

      let pageRes: FetchResult
      try {
        pageRes = await this.gateFetch(taskId, q.url, chFetchCfg, { minGapMs: interval })
        if (pageRes.blocked && parseJsonBody(pageRes.html) === undefined) {
          throw new Error('章节页疑似被拦截(验证码/JS挑战)')
        }
      } catch (firstErr: any) {
        if (firstErr?.name === 'AbortError' || firstErr?.code === 'ABORT_ERR') throw firstErr
        if (firstErr?.name === 'HostGateTimeout') throw firstErr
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
          throw firstErr
        }
        try {
          pageRes = await this.gateFetch(
            taskId, q.url,
            { ...chFetchCfg, engine: 'browser', waitMs: Math.max(chFetchCfg.waitMs || 0, 2500) },
            { minGapMs: interval },
          )
          if (pageRes.blocked) {
            throw new Error('章节页浏览器渲染后仍疑似被拦截(验证码/JS挑战)')
          }
        } catch (secondErr: any) {
          if (secondErr?.name === 'AbortError' || secondErr?.code === 'ABORT_ERR') throw secondErr
          if (secondErr?.name === 'HostGateTimeout') throw secondErr
          throw firstErr
        }
      }
      const parsedC = await parseContent(q.url, pageRes.html, rule.content, chContentCfg)
      // 内容响应字体动态映射: aaawz 类源站内容 API 响应携带 font.url(与 toc 字体不同!
      // 实测 toc= eef18399 / content= 90a8ffc1), 必须按本响应字体生成映射表 ——
      // 内容字体映射优先于 manifest.fontMap(toc 字体)与静态表
      let contentFontMap: Map<number, number> | undefined
      try {
        const j = parseJsonBody(pageRes.html) as { font?: { url?: string } } | undefined
        const u = j?.font?.url
        if (typeof u === 'string' && u.length > 0) {
          const abs = absolutize(u, q.url)
          if (/^https?:\/\//.test(abs)) {
            contentFontMap = await ensureFontMap(abs).catch(() => undefined)
            if (!contentFontMap) await this.log(taskId, 'warn', `内容字体映射生成失败, 回退 toc/静态表: ${abs.slice(-30)}`)
          }
        }
      } catch { /* 非 JSON 响应(browser 渲染/HTML 站) */ }
      const cleanCfg = contentFontMap
        ? { ...rule.clean, fontMapData: contentFontMap }
        : manifest.fontMap ? { ...rule.clean, fontMapData: manifest.fontMap } : rule.clean
      let cleaned = cleanContentHtml(parsedC.content, cleanCfg)
      // 正文图片本地化(对标关关 PubContentImages + DownImage)
      if ((rule.clean as any)?.downloadContentImages && /<img\b/i.test(cleaned)) {
        const imgSrcs = [...cleaned.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1])
        let rewritten = 0
        for (const src of imgSrcs.slice(0, 20)) {
          const abs = absolutize(src, q.url)
          if (!/^https?:\/\//i.test(abs)) continue
          try {
            const ires = await fetchBinary(abs, chContentCfg)
            if (!ires?.buf) continue
            const savedName = await saveContentImage(ires.buf, abs)
            if (savedName) {
              cleaned = cleaned.split(src).join(`/api/public/cover?file=${encodeURIComponent(savedName)}`)
              rewritten++
            }
          } catch { /* 单图失败不断章 */ }
        }
        if (rewritten > 0) stats.imagesSaved = (stats.imagesSaved || 0) + rewritten
      }
      // 单遍剥壳
      const isPlainText = rule.clean?.plainText === true
      let plainLen: number
      let plainForTxt: string
      if (isPlainText) {
        plainLen = cleaned.length
        plainForTxt = /\n{3,}/.test(cleaned) ? cleaned.replace(/\n{3,}/g, '\n\n') : cleaned
      } else {
        const stripped = cleaned.replace(/<[^>]+>/g, '')
        plainLen = stripped.length
        plainForTxt = /\n{3,}/.test(stripped) ? stripped.replace(/\n{3,}/g, '\n\n') : stripped
      }
      const chId0 = q.chId
      let rel: string | null = null
      // 内容哈希去重 + 近重复检测(per-book manifest)
      const CONTENT_HASH_DEDUP_THRESHOLD = 3
      const CONTENT_HASH_MIN_LEN = 200
      if (cleaned.length >= CONTENT_HASH_MIN_LEN) {
        const hash = fnv1aHash32(cleaned)
        const count = (manifest.contentHashCounts.get(hash) || 0) + 1
        manifest.contentHashCounts.set(hash, count)
        if (count >= CONTENT_HASH_DEDUP_THRESHOLD) {
          manifest.placeholderSkipped++
          if (manifest.placeholderSkipped === 1 || manifest.placeholderSkipped % 10 === 0) {
            await this.log(taskId, 'warn', `bc: 疑似占位正文跳过 (内容哈希 ${hash} 在本书已出现 ${count} 次): ${q.title.slice(0, 60)}; 章节保持未采集, 下次增量重试`)
          }
          return 'placeholder'
        }
        const DUP_SIM_THRESHOLD: number = (rule.clean as any)?.duplicateSimilarity || 0
        if (DUP_SIM_THRESHOLD > 0) {
          const sh = shingles(cleaned)
          let nearDup = false
          for (const prev of manifest.dupRing) {
            if (jaccard(sh, prev) >= DUP_SIM_THRESHOLD) { nearDup = true; break }
          }
          if (nearDup) {
            manifest.placeholderSkipped++
            if (manifest.placeholderSkipped === 1 || manifest.placeholderSkipped % 10 === 0) {
              await this.log(taskId, 'warn', `bc: 疑似近重复占位跳过 (相似度≥${DUP_SIM_THRESHOLD}): ${q.title.slice(0, 60)}; 章节保持未采集`)
            }
            return 'placeholder'
          }
          manifest.dupRing.push(sh)
          if (manifest.dupRing.length > 20) manifest.dupRing.shift()
        }
      }
      // txt 落盘
      if (taskCfg.storageMode === 'txt') {
        rel = await saveChapterTxt(bookId, q.idx, q.title, plainForTxt)
      }
      const storage = taskCfg.storageMode === 'txt' ? 'txt' : 'db'
      // 内容完整性校验(checktxt): blocked(鉴黄) → empty → failed(errPattern) → truncated(minLen) → ok
      const length = cleaned.replace(/<[^>]+>/g, '').replace(/&[a-z]+;/gi, '').replace(/\s+/g, '').length
      let cStatus = 'ok'
      const cLen = length
      if (!cleaned || length === 0) {
        cStatus = 'empty'
      } else {
        // 鉴黄检测(章节级): 书级检测漏网的色情正文在此拦截。命中即清空正文(content=null)
        // 并标 contentStatus='blocked' —— 不展示非法内容, 也不入增量重采队列(scanBookCompleteness
        // 仅重采 empty/truncated/failed, blocked 永久跳过避免反复抓取同一非法章)。
        // 与书级同口径: 默认关闭, 仅 clean.contentGuard.enabled === true 时生效
        const chGuard = (rule.clean as any)?.contentGuard as ContentGuardConfig | undefined
        if (chGuard?.enabled === true) {
          const chV = detectIllegalChapter(plainForTxt, chGuard)
          if (chV.blocked) {
            stats.skipped = (stats.skipped || 0) + 1
            await this.log(taskId, 'warn', `章节鉴黄拦截: 《${q.title.slice(0, 40)}》${chV.reason}, 清空内容标记blocked`)
            // 清空正文不入库(content=null), 标 blocked 永久跳过; txt 模式 rel 已写盘 → 不引用(留孤儿文件)
            const blockedCleaned = ''
            const blockedLen = 0
            if (chId0) {
              shared.pendingUpdates.push({ bookId, chId: chId0, q, rel: '', cleaned: blockedCleaned, plainLen: blockedLen, storage, contentStatus: 'blocked', contentLength: 0, sourceRuleId: taskCfg.id || '' })
            } else {
              shared.pendingCreates.push({ bookId, q, rel: '', cleaned: blockedCleaned, plainLen: blockedLen, storage, contentStatus: 'blocked', contentLength: 0, sourceRuleId: taskCfg.id || '' })
            }
            return 'ok'
          }
        }
        if (errPattern) {
          try { if (new RegExp(errPattern, 'i').test(cleaned)) cStatus = 'failed' } catch { /* 无效正则 */ }
        }
        if (cStatus === 'ok') {
          const minLen = (rule.clean as any)?.minChapterTextLength || 0
          if (minLen > 0 && plainLen < minLen) cStatus = 'truncated'
        }
      }
      const sourceRuleId = taskCfg.id || ''
      if (chId0) {
        shared.pendingUpdates.push({ bookId, chId: chId0, q, rel, cleaned, plainLen, storage, contentStatus: cStatus, contentLength: cLen, sourceRuleId })
      } else {
        shared.pendingCreates.push({ bookId, q, rel, cleaned, plainLen, storage, contentStatus: cStatus, contentLength: cLen, sourceRuleId })
      }
      return 'ok'
    } catch (e: any) {
      if (e?.isFetchTimeout) {
        stats.errors++
        shared.consecutiveErrs++
        await this.log(taskId, 'error', `章节失败(源站超时) ${q.title.slice(0, 60)}: ${q.url.slice(0, 120)}`)
        return 'timeout'
      }
      if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') {
        return 'abort'
      }
      if (e?.name === 'HostGateTimeout') {
        await this.log(taskId, 'warn', `章节 ${q.title.slice(0, 60)} 同站并发闸门等待超时(host:${hostGateKeyOf(q.url) || '未知'}), 章节保持未采集; 稍后增量重试可恢复`)
        return 'hostgate'
      }
      stats.errors++
      shared.consecutiveErrs++
      await this.log(taskId, 'error', `章节失败 ${q.title}: ${e?.message?.slice(0, 100)}`)
      return 'error'
    }
  }

  // ================== Phase B: 单本书正文采集(按单本方式) ==================
  /**
   * 单本书正文批次循环 —— per-book SharedContentState(熔断/加速/pending buffer 独立),
   * 从 manifest.queue splice 批次, Promise.all(crawlChapterTask), flushPending.
   * 不调 finalizeBook(由 scanBookCompleteness 在补采完成后调用).
   * 单本模式专注一本书; 范围模式每本书独立走此流程(多本并行由 runBooksParallel 编排).
   */
  private async crawlBookContent(
    taskId: string,
    manifest: BookManifest,
    rt: TaskRuntime,
    myEpoch: number,
    progress: TaskProgress,
    stats: TaskStats,
    nextThreads: () => number,
    nextInterval: () => number,
  ): Promise<void> {
    if (manifest.queue.length === 0) return
    // per-book shared state(熔断/pending buffer 独立, 不跨书污染; 加速档位已迁至
    // hostgate per-host 层, 跨书/跨轮共享无需 per-book 状态)
    const shared: SharedContentState = {
      consecutiveErrs: 0,
      pendingUpdates: [], pendingCreates: [],
      done: 0, batchSeq: 0, lastLoggedThread: -1, lastLoggedInterval: -1,
    }
    await this.log(taskId, 'info', `《${manifest.bookName}》正文采集: ${manifest.queue.length}章(流水线)`)

    const WRITE_FLUSH_THRESHOLD = 32

    // hh-a flush swap-out: 取走当前 pending 后清空 shared 引用 —— flush 事务进行中
    // 其它 worker 新 push 的条目落在【新数组】上, 不会被结尾清空误删(丢章修复);
    // 失败回退条目(p2025Fallens/create 失败)push 回新数组等下一轮。
    // 旧批间 barrier 模式下 flush 只在 Promise.all 之后调用(无并发 push)才安全,
    // worker pool 下必须 swap-out。
    const flushPending = async (): Promise<void> => {
      const updates = shared.pendingUpdates
      const creates = shared.pendingCreates
      if (updates.length === 0 && creates.length === 0) return
      shared.pendingUpdates = []
      shared.pendingCreates = []
      const now = new Date()
      const rawUpdate = (w: PendingWrite) => {
        const content = w.storage === 'txt' ? null : w.cleaned
        const filePath = w.storage === 'txt' ? w.rel : null
        return db.$executeRaw`UPDATE "Chapter" SET "content" = ${content}, "filePath" = ${filePath}, "storage" = ${w.storage}, "wordCount" = ${w.plainLen}, "fetched" = ${1}, "contentStatus" = ${w.contentStatus}, "contentLength" = ${w.contentLength}, "sourceRuleId" = ${w.sourceRuleId}, "updatedAt" = ${now} WHERE "id" = ${w.chId}`
      }
      const p2025Fallens: PendingWrite[] = []
      if (updates.length > 0) {
        try {
          const results = await db.$transaction(updates.map((w) => rawUpdate(w)))
          updates.forEach((w, i) => {
            const r = results[i]
            if (typeof r !== 'number' || r === 0) p2025Fallens.push(w)
          })
        } catch {
          const results = await Promise.allSettled(updates.map((w) => rawUpdate(w)))
          updates.forEach((w, i) => {
            const r = results[i]
            if (r.status === 'rejected') p2025Fallens.push(w)
            else if (r.value === 0) p2025Fallens.push(w)
          })
        }
      }
      const allCreates: PendingWrite[] = [
        ...creates.map((c) => ({ ...c, chId: '' })),
        ...p2025Fallens,
      ]
      let createFailures = 0
      if (allCreates.length > 0) {
        try {
          await db.chapter.createMany({
            data: allCreates.map((w) => ({
              bookId: w.bookId, idx: w.q.idx, title: w.q.title, url: w.q.url, volume: w.q.volume,
              content: w.storage === 'txt' ? null : w.cleaned,
              filePath: w.rel, storage: w.storage,
              wordCount: w.plainLen, fetched: true,
              contentStatus: w.contentStatus, contentLength: w.contentLength, sourceRuleId: w.sourceRuleId,
            })),
          })
        } catch {
          for (const w of allCreates) {
            try {
              await db.chapter.create({
                data: {
                  bookId: w.bookId, idx: w.q.idx, title: w.q.title, url: w.q.url, volume: w.q.volume,
                  content: w.storage === 'txt' ? null : w.cleaned,
                  filePath: w.rel, storage: w.storage,
                  wordCount: w.plainLen, fetched: true,
                  contentStatus: w.contentStatus, contentLength: w.contentLength, sourceRuleId: w.sourceRuleId,
                },
              })
            } catch (e: unknown) {
              if (e instanceof Error && (e as any).code === 'P2002') continue
              createFailures++
              stats.errors++
              shared.consecutiveErrs++
              const createErrMsg = e instanceof Error ? e.message : String(e)
              await this.log(taskId, 'error', `章节创建失败 ${w.q.title}: ${createErrMsg.slice(0, 100)}`)
            }
          }
        }
      }
      const successCount = (updates.length - p2025Fallens.length) + (allCreates.length - createFailures)
      stats.chaptersUpdated += successCount
      shared.done += successCount
      progress.contentDone = (progress.contentDone || 0) + successCount  // 全局累加(跨书并行安全: JS 单线程 await 协作式)
      if (successCount > 0) shared.consecutiveErrs = 0
      // 加速档位已迁至 hostgate per-host 层(gateFetch 的 reportHostSuccess 自动计账升档),
      // 此处仅保留连败清零(成功即洗掉失败链)与进度落库
      await this.saveProgress(taskId, progress, stats)
    }

    // worker pool 并发安全 flush: 单飞(同时只有一个 flush 在跑) + 条件判定。
    // 第二个 worker 走到这里时等在飞的 flush 结束即可(它的条目在 swap-out 后的新数组, 下一轮 flush 处理)。
    let flushInFlight: Promise<void> | null = null
    const maybeFlush = async (): Promise<void> => {
      const pendingCount = shared.pendingUpdates.length + shared.pendingCreates.length
      if (pendingCount === 0) return
      const shouldFlush = pendingCount >= WRITE_FLUSH_THRESHOLD || shared.consecutiveErrs > 0 || manifest.queue.length === 0
      if (!shouldFlush) return
      if (flushInFlight) { await flushInFlight.catch(() => {}); return }
      flushInFlight = flushPending().finally(() => { flushInFlight = null })
      try { await flushInFlight } catch { /* flushPending 内部已逐条兜底, 不上抛断流水线 */ }
    }

    // hh-a 持续流水线(替换批间 barrier): 旧"splice 批 → Promise.all → 下一批"的批尾
    // 空转(慢章拖累整批)消除 —— N 个 worker 持续从共享 queue 取章, 各自 gateFetch
    // (HostGate 同站准入+限速保护不变), 完成即入 pending buffer, 攒够阈值异步落库。
    // 在线调参/暂停/停止/熔断语义全保留:
    //   - 暂停/停止: 每 worker 章循环开头检查(原批循环同款 600ms sleep)
    //   - 在线调参: 每完成 CFG_REFRESH_CHAPTERS 章由单飞 refreshCfg 读 DB 快照
    //   - 熔断: 任一 worker 发现连续错误达阈值 → circuitBreak 置位 → 全员退出 → 上抛
    const CFG_REFRESH_CHAPTERS = 30
    let refreshInFlight = false
    let cfgChapters = 0
    let circuitBreak = false
    // 在线调参快照(容器对象: TS 对 let 的闭包赋值 narrowing 不可靠, 属性访问正常)
    const liveCfg: { interval: { min: number; max: number } | null; threads: { min: number; max: number } | null } = {
      interval: null, threads: null,
    }

    const refreshCfg = async (): Promise<void> => {
      refreshInFlight = true
      try {
        const live = await db.task.findUnique({
          where: { id: taskId },
          select: { threadMin: true, threadMax: true, intervalMin: true, intervalMax: true, status: true },
        })
        if (live) {
          if (live.status === 'stopped') rt.stopped = true
          if (live.status === 'paused' && !rt.paused) {
            rt.paused = true
            await this.log(taskId, 'warn', '检测到任务状态为暂停, 流水线挂起(点击继续可恢复)')
          }
          liveCfg.threads = { min: clampMin(live.threadMin, live.threadMax), max: live.threadMax }
          liveCfg.interval = { min: clampMin(live.intervalMin, live.intervalMax), max: live.intervalMax }
        }
      } catch { /* 读取失败沿用快照 */ }
      refreshInFlight = false
    }

    // per-chapter interval: 基线(在线快照 randInt 保持随机抖动) × 退避 × host 加速档位,
    // 下限钳 SPEEDUP_FLOOR_MS(hostgate 准入侧再乘 rateScale, 两层相乘 = 最终节奏)
    const chapterInterval = (speedupMultiplier: number): number => {
      const backoffMultiplier = shared.consecutiveErrs >= 3
        ? Math.min(8, Math.pow(2, Math.floor((shared.consecutiveErrs - 3) / 2) + 1))
        : 1
      const li = liveCfg.interval
      const base = li ? randInt(li.min, li.max) : nextInterval()
      return Math.max(SPEEDUP_FLOOR_MS, Math.round(base * backoffMultiplier * speedupMultiplier))
    }

    const running = new Set<Promise<void>>()
    let widSeq = 0

    const worker = async (wid: number): Promise<void> => {
      while (true) {
        if (rt.stopped || rt.epoch !== myEpoch) return
        while (rt.paused && !rt.stopped && rt.epoch === myEpoch) await sleep(600)
        if (rt.stopped || rt.epoch !== myEpoch) return
        if (shared.consecutiveErrs >= CIRCUIT_ERROR_LIMIT) { circuitBreak = true; return }
        const q = manifest.queue.shift()
        if (!q) return
        cfgChapters++
        if (cfgChapters >= CFG_REFRESH_CHAPTERS && !refreshInFlight && manifest.queue.length > 0) {
          cfgChapters = 0
          void refreshCfg().then(() => {
            // 在线调参 threads 上调 → 追加 worker(下调自然回落: 存量 worker 采完队列退出)
            const lt = liveCfg.threads
            if (lt && !rt.stopped && rt.epoch === myEpoch) {
              const target = randInt(lt.min, lt.max)
              while (running.size < target) {
                const p = worker(++widSeq).finally(() => running.delete(p))
                running.add(p)
              }
            }
          })
        }
        // host 加速档位每请求准实时读取(升/降档下一请求即生效)
        const interval = chapterInterval(hostSpeedupMultiplier(q.url))
        const ltShow = liveCfg.threads
        progress.lastThread = ltShow ? randInt(ltShow.min, ltShow.max) : 0
        progress.lastInterval = interval
        await this.crawlChapterTask(taskId, manifest, q, interval, shared, rt, myEpoch, stats)
        await maybeFlush()
      }
    }

    const startThreads = nextThreads()
    const workerCount = Math.max(1, Math.min(startThreads, 24))
    await this.log(taskId, 'info', `⚙ 《${manifest.bookName}》流水线启动: ${workerCount} worker × ${manifest.queue.length}章队列`)
    for (let i = 0; i < workerCount; i++) {
      const p = worker(++widSeq).finally(() => running.delete(p))
      running.add(p)
    }
    // 等全部 worker 退出(含在线调参追加的): race 到最后一个
    while (running.size > 0) {
      await Promise.race([...running])
    }
    await flushPending()
    if (circuitBreak) {
      await this.log(taskId, 'error', `🔴 《${manifest.bookName}》熔断中止: 连续 ${shared.consecutiveErrs} 章失败(上游异常/被反爬), 停止继续请求; autoRefresh 任务将自动重试`)
      await this.saveProgress(taskId, progress, stats)
      const cbErr = new Error(`连续 ${shared.consecutiveErrs} 章采集失败, 触发连续错误熔断(阈值 ${CIRCUIT_ERROR_LIMIT})`)
      ;(cbErr as any).isCircuitBreak = true
      throw cbErr
    }
  }

  // ================== Phase B: 单本书扫描补漏(增量直到完整) ==================
  /**
   * 扫描该书 contentStatus != 'ok' 或 fetched=false 的章节, 重建 queue 调 crawlBookContent 补采,
   * 循环直到全部 ok 或达 MAX_ROUNDS(3轮). 完成后调 finalizeBook(回写 wordCount/latestChapter/WAL/suggest).
   * 对标关关 checktxt 完整性校验 + 重修机制: 每本书采完后扫描遗漏, 增量补采直到完整.
   */
  private async scanBookCompleteness(
    taskId: string,
    manifest: BookManifest,
    rt: TaskRuntime,
    myEpoch: number,
    progress: TaskProgress,
    stats: TaskStats,
    nextThreads: () => number,
    nextInterval: () => number,
  ): Promise<void> {
    // hh-a: MAX_ROUNDS 3→2 —— 一轮补漏 + 一轮验证足够(补漏 worker pool 已消除批尾
    // 空转, 补漏轮成功率显著提升); 第 3 轮实际是重复扫描的尾延迟, 留给增量重试机制
    const MAX_ROUNDS = 2
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      if (rt.stopped || rt.epoch !== myEpoch) return
      // 查询未完整章节: fetched=false(从未采) 或 contentStatus in [empty/truncated/failed](非ok且非blocked)
      // blocked=鉴黄永久拦截章, 不入增量重采(反复抓同一非法章无意义且消耗配额); truncated=短章节
      // (正文<minChapterTextLength), 增量重采覆盖(源站可能后续补全内容)
      const missing = await db.chapter.findMany({
        where: {
          bookId: manifest.bookId,
          OR: [
            { fetched: false },
            { contentStatus: { in: ['empty', 'truncated', 'failed'] } },
          ],
        },
        select: { id: true, url: true, title: true, volume: true, idx: true },
        take: 100000,
      })
      if (missing.length === 0) {
        if (round > 1) await this.log(taskId, 'success', `《${manifest.bookName}》扫描补漏完成: 全部章节内容完整(ok)`)
        break
      }
      await this.log(taskId, round === 1 ? 'info' : 'warn',
        `《${manifest.bookName}》扫描补漏第${round}轮: 发现 ${missing.length} 章未完整(未采/empty/truncated/failed), 增量补采(blocked章已永久跳过)`)
      manifest.queue = missing.map((c) => ({ chId: c.id, title: c.title, url: c.url, volume: c.volume || '', idx: c.idx }))
      manifest.remaining = manifest.queue.length
      await this.crawlBookContent(taskId, manifest, rt, myEpoch, progress, stats, nextThreads, nextInterval)
    }
    await this.finalizeBook(taskId, manifest, rt, myEpoch, progress, stats)
  }

  // ================== Phase B: 多本并行(按单本方式逐本采集+扫描补漏) ==================
  /**
   * 对每本 manifest 并行调 crawlBookContent → scanBookCompleteness(每本独立完整流程).
   * 并发度钳 6(hh-a: 原 4, HostGate 按站限流保护同站; 跨站天然并行 —— 提钳缩短
   * 多书场景尾延迟; 单本书内 worker pool 自带并发, 此钳只影响同时采几本). 单本模式 manifests.length=1
   * 退化为专注一本书. 每本书采集完成后扫描补漏(contentStatus != ok 增量补采直到完整).
   * 单本失败不中断其他书(该书保持未完成, 下次增量重试).
   */
  private async runBooksParallel(
    taskId: string,
    manifests: BookManifest[],
    rt: TaskRuntime,
    myEpoch: number,
    progress: TaskProgress,
    stats: TaskStats,
    nextThreads: () => number,
    nextInterval: () => number,
  ): Promise<void> {
    const concurrency = Math.max(1, Math.min(nextThreads(), 6))
    progress.phase = 'content'
    progress.tocTotal = manifests.reduce((s, m) => s + m.tocItems.length, 0)
    progress.contentDone = 0
    progress.contentTotal = manifests.reduce((s, m) => s + m.queue.length, 0)
    progress.phaseNote = `正文按单本方式并行: ${manifests.length} 本书 (${concurrency} 并发, 每本采集+扫描补漏)`
    await this.saveProgress(taskId, progress, stats)
    await this.log(taskId, 'info', `Phase B 正文按单本方式: ${manifests.length} 本书 (${concurrency} 并发, 每本独立采集+扫描补漏直到完整)`)

    const queue = [...manifests]
    const workers: Promise<void>[] = []
    for (let w = 0; w < concurrency; w++) {
      workers.push((async () => {
        while (queue.length > 0) {
          if (rt.stopped || rt.epoch !== myEpoch) break
          while (rt.paused && !rt.stopped && rt.epoch === myEpoch) await sleep(600)
          if (rt.stopped || rt.epoch !== myEpoch) break
          const m = queue.shift()
          if (!m) break
          try {
            // 按单本方式: 先正文采集, 再扫描补漏(增量直到完整), 补采完成调 finalizeBook
            await this.crawlBookContent(taskId, m, rt, myEpoch, progress, stats, nextThreads, nextInterval)
            await this.scanBookCompleteness(taskId, m, rt, myEpoch, progress, stats, nextThreads, nextInterval)
          } catch (e: any) {
            if (e?.isCircuitBreak) throw e
            // 单本失败不中断其他书(该书保持未完成, 下次增量重试)
            stats.errors++
            await this.log(taskId, 'error', `《${m.bookName}》采集失败: ${e?.message?.slice(0, 100)}`)
            // 仍尝试 finalize(回写已采实况, 短路完成日志若停止/漂移)
            if (!m.finalized) {
              m.finalized = true
              await this.finalizeBook(taskId, m, rt, myEpoch, progress, stats).catch(() => {})
            }
          }
        }
      })())
    }
    await Promise.all(workers)
    if (rt.epoch === myEpoch) await this.saveProgress(taskId, progress, stats)
  }


  // ================== Phase B: 单本书收尾 ==================
  /**
   * per-book completion —— Phase B 中某书所有章节处理完后触发:
   * wordCount/latestChapter 回写 + WAL checkpoint + 完成日志 + 下拉词 + autoTranslate + booksDone++.
   * 停止/漂移路径同样调用(回写已采实况), 但完成日志/suggest/autoTranslate/booksDone++ 短路(归新循环).
   */
  private async finalizeBook(
    taskId: string,
    manifest: BookManifest,
    rt: TaskRuntime,
    myEpoch: number,
    progress: TaskProgress,
    stats: TaskStats,
  ): Promise<void> {
    const { bookId, bookName, tocItems, adPats, taskCfg } = manifest
    // 聚合 wordCount(已采章节)
    const agg = await db.chapter.aggregate({ where: { bookId, fetched: true }, _sum: { wordCount: true }, _count: true }).catch(() => ({ _sum: { wordCount: 0 }, _count: 0 }))
    const lastTocTitle = tocItems[tocItems.length - 1]?.title
    const lastChapterCleaned = lastTocTitle ? cleanChapterTitle(lastTocTitle, bookName, adPats) : ''
    const latestChapter = lastChapterCleaned && lastChapterCleaned !== '未命名章节' ? lastChapterCleaned.slice(0, 100) : ''
    await db.book.update({
      where: { id: bookId },
      data: { wordCount: (agg as any)._sum.wordCount || 0, latestChapter },
    }).catch(() => {})
    // WAL checkpoint per-book —— wal_checkpoint 返回结果行(busy/log/checkpointed 三列),
    // SQLite 连接器禁止 $executeRaw 执行"返回结果的语句"(实测每书报
    // "Execute returned results, which is not allowed in SQLite"), 改 $queryRaw;
    // .catch(() => {}) 保留: checkpoint 失败不影响采集主链路
    await db.$queryRaw`PRAGMA wal_checkpoint(PASSIVE)`.catch(() => {})

    if (rt.stopped || rt.epoch !== myEpoch) return
    const phNote = manifest.placeholderSkipped > 0 ? ` (占位跳过${manifest.placeholderSkipped}章, 下次增量重试)` : ''
    const filterNote = manifest.filteredChapters > 0 ? ` (标题过滤${manifest.filteredChapters}章)` : ''
    const nonOkCount = await db.chapter.count({ where: { bookId, contentStatus: { not: 'ok' } } }).catch(() => 0)
    const qualityNote = nonOkCount > 0 ? ` | 内容质量: ${manifest.chaptersDone - nonOkCount}/${manifest.chaptersDone} ok (${nonOkCount}章待重采)` : ''
    await db.book.update({ where: { id: bookId }, data: { lastChapterIdx: tocItems.length } }).catch(() => {})
    await this.log(taskId, 'success', `《${bookName}》完成: ${manifest.chaptersDone}章正文已采集 (共${tocItems.length}章)${phNote}${filterNote}${qualityNote}`)

    // 下拉词(对标关关搜索引擎关键词扩展)
    // 效率优化(后台化): 5 引擎各 8s 超时, 引擎不可达环境(沙箱/断网)每本书收尾白等
    // ~8.8s 且阻塞 book worker 槽(30 本书 = ~4.5 分钟纯等待); 转后台后收尾立即返回,
    // tags/stats 落库照常(fire-and-forget, 与 autoTranslate 同形态)
    if (taskCfg.autoSuggest && bookName) {
      void (async () => {
        try {
          const sug = await fetchSuggestKeywords(bookName, 12, manifest.fetchCfg.proxyUrl)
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
          await this.log(taskId, 'warn', `下拉关键词失败: ${e?.message?.slice(0, 80)}`).catch(() => {})
        }
      })()
    }
    // autoTranslate fire-and-forget
    void autoTranslateBook(bookId, bookName)

    progress.booksDone++
    await this.saveProgress(taskId, progress, stats)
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
      // 占位封面识别(用户需求): 源站对无封面书返回"暂无封面"样图 → 不转存, cover 保持''
      // (查询层 cover not '' 过滤空值, 图文区不再出现占位图卡片)
      if (await isPlaceholderSourceBytes(bin.buf)) {
        await this.log(taskId, 'info', `封面为"暂无封面"占位图, 已跳过转存: ${coverUrl.slice(0, 120)}`).catch(() => {})
        return
      }
      // 记录替换前的封面: 重采每次都转存新文件名, 旧文件不回收会随采集轮次无限堆积
      const prevCover = await db.book.findUnique({ where: { id: bookId }, select: { cover: true } }).catch(() => null)
      const saved = await saveCoverWebp(bin.buf, `book_${Date.now()}_${Math.floor(Math.random() * 9999)}`)
      if (!saved) return
      // 回填 cover: P2025(书被并发删除)静默跳过; 其余 DB 故障也静默(cover 非关键)
      await db.book.update({ where: { id: bookId }, data: { cover: saved } }).catch((e: any) => {
        if (e?.code === 'P2025') return
        // 非删除型故障: 记 warn 但不抛(fire-and-forget 调用方 .catch 兜底)
        console.warn(`[runner] 封面回填失败(book:${bookId}): ${String(e?.message || e).slice(0, 120)}`)
      })
      stats.coversSaved++
      // 回收被替换的旧本地封面(外链/空值跳过; 仍被其他书引用则保留; 尽力而为)
      const oldCover = prevCover?.cover || ''
      if (oldCover && oldCover !== saved) {
        const refs = await db.book.count({ where: { cover: oldCover } }).catch(() => 1)
        if (refs === 0) await deleteCoverFile(oldCover)
      }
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


/** aaawz 类纯 JSON API 站业务错误体判定(修复: 真实响应自带 error 字段误伤 —— 实测
 *  aaawz api-info 成功载荷含 32 个业务字段且 error:"1" 是"无错误"标志, 修前把成功
 *  响应整书跳过)。判据: 含非空 error 字段 且 字段数 ≤5(裸错误体 {"error":"…"},
 *  真实业务响应字段远多于此), error:0 是"无错误"语义不命中 */
function isApiErrorBody(json: unknown): boolean {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false
  const j = json as Record<string, unknown>
  const v = j.error
  if (typeof v === 'number') { if (v === 0) return false }
  else if (typeof v === 'string') { if (v.trim() === '') return false }
  else return false
  return Object.keys(j).length <= 5
}

// ---------- 工具 ----------
function randInt(min: number, max: number): number {
  min = Math.max(1, min || 1)
  max = Math.max(min, max || min)
  return Math.floor(Math.random() * (max - min + 1)) + min
}
/** bc: FNV-1a 32 位哈希(快, 无依赖, 单本书范围内冲突率可忽略) —— 提为模块函数供 crawlChapterTask 复用 */
function fnv1aHash32(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}

/** 反 SEO 长尾词书名清洗 —— 站点为 SEO 把同一本书用"真实书名+长尾词"变体重复生成多本
 *  (如《重生之都市修仙全文阅读》《重生之都市修仙最新章节笔趣阁》), 清洗末尾 SEO 后缀恢复真实书名.
 *  配合同书去重只采一本; 入库书名用清洗后的真实书名(非长尾词).
 *  词典只含明确的 SEO 组合后缀(多字), 不含可能误伤真实书名的短词(最新/全文/免费等).
 *  循环去掉末尾匹配(最多4轮, 防组合后缀如"全文阅读最新章节"); 清洗后过短(<2字)保留原名. */
const SEO_TAIL_WORDS = [
  '全文阅读', '最新章节', '笔趣阁', 'txt下载', '无弹窗广告', '无弹窗', '完整版全文',
  '完整版', '完结版', '免费阅读', '在线阅读', '无广告', '无删减版', '精校版', '校对版',
  '全本完结', '最新更新', '全文免费', '无弹窗阅读', '无弹窗全文', '手机阅读', '在线观看',
  'txt全集下载', 'epub下载', 'pdf下载', '无错版', '精校完整版', '八一中文网', '顶点小说',
  '快眼看书', '随风小说', '八零电子书', '书海阁', '全本小说', '完结小说', '全文txt',
  'txt全文', '全文在线', '在线全文', '免费全文', '免费全本', '全本免费', '完整全文',
  '最新章节列表', '章节目录', '全文目录', '最新章節', '全文閱讀',
]
const SEO_TAIL_SUFFIX_RE = /[\s\-_·•|/\\：:，,。.、】\]）)"']+$/
function cleanSeoBookName(name: string): string {
  if (!name || name.length < 4) return name
  let cleaned = name.trim()
  let prev = ''
  for (let i = 0; i < 4 && prev !== cleaned && cleaned.length > 0; i++) {
    prev = cleaned
    const lower = cleaned.toLowerCase()
    for (const tail of SEO_TAIL_WORDS) {
      if (lower.endsWith(tail.toLowerCase())) {
        cleaned = cleaned.slice(0, cleaned.length - tail.length).replace(SEO_TAIL_SUFFIX_RE, '')
        break
      }
    }
  }
  return cleaned.length >= 2 ? cleaned : name
}

/** 书名去噪归一化 —— 用于同书变体去重的精确匹配键。
 *  处理站点对同一本书的书名变体噪声: 《》【】书名号 / 括号注释(新)(全)(上)(完结) /
 *  全半角差异 / 标点符号 / 大小写 / SEO 长尾词后缀(复用 cleanSeoBookName) / 前后空白。
 *  归一化后"《重生之都市修仙》(全文阅读)" "重生之都市修仙" "重生之都市修仙·全" → 同一 key
 *  "zhongshengzhidushixiuxian", 变体去重只采一本。
 *  注意: 不做语义近音/同义词替换(无法可靠判定), 仅做字符级归一; 同名不同作者的书
 *  由 computeTitleKey 拼接作者区分 */
function normalizeBookTitle(name: string): string {
  if (!name) return ''
  // 先过 cleanSeoBookName 去 SEO 长尾词后缀(如"全文阅读"/"笔趣阁")
  let s = cleanSeoBookName(name).trim()
  // 去书名号/方括号(保留内容)
  s = s.replace(/[《【「『]/g, '').replace(/[》】」』]/g, '')
  // 去括号注释: (新)(全)(上)(下)(中)(完结)(全文)(精校)... 全/半角括号均处理
  s = s.replace(/[（(][^）()（）]*[）)]/g, '')
  // 全角→半角(字母数字标点), 使 NP/3P/SM 等关键词在全角写法下仍统一
  s = s.replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
  // 繁→简(检测未命中原样返回): 同书繁简变体("復仇" vs "复仇")归一
  s = t2sText(s)
  // 去所有标点/符号/空白(只保留字母数字与 CJK), \p{L}\p{N} 覆盖中日韩文字
  s = s.replace(/[^\p{L}\p{N}]/gu, '')
  // 小写(英文部分)
  s = s.toLowerCase()
  return s
}

/** 作者归一化 —— 去标点/空白/全半角统一/繁简, 小写。与 normalizeBookTitle 同口径但更宽松
 *  (作者名更短, 不去 SEO 后缀)。用于 titleKey 拼接区分同名不同作者 */
function normalizeAuthor(author: string): string {
  if (!author) return ''
  let s = String(author).trim()
  s = s.replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
  s = t2sText(s)
  s = s.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
  return s
}

/** 计算书籍去重键: normalizeBookTitle + '|' + normalizeAuthor。
 *  同书变体(书名噪声不同但实质同一本)归一后 titleKey 相同 → 去重只采一本;
 *  同名不同作者 titleKey 不同 → 各自独立入库。
 *  截断 120 字符(SQLite TEXT 无上限但索引性能考量), 归一后超长极少 */
function computeTitleKey(name: string, author: string): string {
  const t = normalizeBookTitle(name)
  const a = normalizeAuthor(author)
  if (!t) return '' // 书名归一后为空(纯符号/纯空白)无法去重, 返回空串跳过 titleKey 查询
  return (t + '|' + a).slice(0, 120)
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

