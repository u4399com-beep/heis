// ============================================================
// 目录序号体检 + 倒序修复(存量数据)
//
// 背景: 采集器早期对 aaawz 类源站(toc API "最新章在前" + 标题字符码反爬)把乱序重排
//   放在字体解码之前 —— 提号整体失败 → 原序保留 → 入库 idx=1 落在大结局, 目录页 /
//   开始阅读 / 上一章下一章 / TXT 导出全部倒置(实测《万相之王》1838 章、《九星霸体诀》
//   7406 章)。runner.ts 已改为"先解码后重排"(根因修复), 本模块处理已入库的存量。
// 判定(保守启发式): 可提号章节 ≥ MIN_VALID 且相邻章号对中"递减"占比 ≥ DESC_RATIO ——
//   正序书(递增)/无号书(楔子·番外)/乱号书(重编号·分卷重启编号)均不命中, 零误伤。
// 修复: 整书 idx 镜像翻转 idx' = maxIdx + 1 - idx(源站倒序的阅读序即原序反转; 无号章
//   保持与相邻章的相对位置, 比"按章号重排"更忠实)。映射为双射 → 不触发
//   @@unique([bookId, idx]); 两阶段(临时负位 → 取反)在同一事务内完成, 中途失败整体回滚。
// ============================================================
import { db } from '@/lib/db'
import { extractChapterNo } from './sorter'

/** 可提号章节数下限(低于此值样本不足, 不判定) */
const MIN_VALID = 8
/** 相邻章号"递减"占比阈值(≥ 该值判倒序) */
const DESC_RATIO = 0.95

export interface TocOrderIssue {
  bookId: string
  name: string
  chapters: number
  /** 可提号章节数 */
  valid: number
  /** 相邻章号对数 */
  pairs: number
  /** 其中递减对数 */
  desc: number
}

export interface TocOrderVerdict {
  reversed: boolean
  valid: number
  pairs: number
  desc: number
}

/** 按 idx 升序的标题序列 → 是否倒序 */
export function tocOrderVerdict(titles: string[]): TocOrderVerdict {
  let prev = NaN
  let pairs = 0
  let desc = 0
  let valid = 0
  for (const t of titles) {
    const n = extractChapterNo(t)
    if (isNaN(n)) continue
    valid++
    if (!isNaN(prev)) {
      pairs++
      if (n < prev) desc++
    }
    prev = n
  }
  const reversed = valid >= MIN_VALID && pairs >= MIN_VALID - 1 && desc / pairs >= DESC_RATIO
  return { reversed, valid, pairs, desc }
}

/** 全库(或指定书)目录序号体检: 返回判定为倒序的书 */
export async function scanTocOrder(bookIds?: string[]): Promise<{ issues: TocOrderIssue[]; scanned: number }> {
  const books = await db.book.findMany({
    where: bookIds && bookIds.length ? { id: { in: bookIds } } : undefined,
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  })
  const issues: TocOrderIssue[] = []
  for (const b of books) {
    const rows = await db.chapter.findMany({
      where: { bookId: b.id },
      orderBy: { idx: 'asc' },
      select: { title: true },
    })
    const v = tocOrderVerdict(rows.map((r) => r.title))
    if (v.reversed) {
      issues.push({ bookId: b.id, name: b.name, chapters: rows.length, valid: v.valid, pairs: v.pairs, desc: v.desc })
    }
  }
  return { issues, scanned: books.length }
}

/** 单本书 idx 镜像翻转(事务内两阶段: 全部取负 → 取反, 双射无冲突) */
async function flipBookIdx(bookId: string): Promise<number> {
  const agg = await db.chapter.aggregate({ where: { bookId }, _max: { idx: true }, _count: true })
  const maxIdx = agg._max.idx
  if (maxIdx === null || agg._count === 0) return 0
  const pivot = maxIdx + 1
  await db.$transaction([
    db.$executeRaw`UPDATE "Chapter" SET "idx" = -(${pivot} - "idx") WHERE "bookId" = ${bookId}`,
    db.$executeRaw`UPDATE "Chapter" SET "idx" = -"idx" WHERE "bookId" = ${bookId} AND "idx" < 0`,
  ])
  return agg._count
}

export interface RepairTocOrderResult {
  repaired: TocOrderIssue[]
  skipped: { bookId: string; name: string; reason: string }[]
}

/**
 * 倒序目录修复: 只处理体检判定为倒序的书(传入 ids 也逐本复核, 非倒序进 skipped)。
 * 运行中的采集任务会并发改写 idx(meta 阶段重排), 存在时拒绝执行。
 */
export async function repairTocOrder(bookIds?: string[]): Promise<RepairTocOrderResult> {
  const running = await db.task.count({ where: { status: 'running' } })
  if (running > 0) {
    throw new Error('有采集任务运行中(会并发改写章节序号), 请等待任务结束后再修复')
  }
  const { issues } = await scanTocOrder(bookIds)
  const wanted = new Set(bookIds || [])
  const issuesById = new Map(issues.map((i) => [i.bookId, i]))
  const skipped: RepairTocOrderResult['skipped'] = []
  if (wanted.size > 0) {
    const named = await db.book.findMany({ where: { id: { in: [...wanted] } }, select: { id: true, name: true } })
    const nameOf = new Map(named.map((b) => [b.id, b.name]))
    for (const id of wanted) {
      if (issuesById.has(id)) continue
      skipped.push({ bookId: id, name: nameOf.get(id) || '', reason: nameOf.has(id) ? '目录非倒序(或章号样本不足), 无需修复' : '书籍不存在' })
    }
  }
  const repaired: TocOrderIssue[] = []
  for (const issue of issues) {
    const n = await flipBookIdx(issue.bookId)
    if (n > 0) repaired.push(issue)
  }
  return { repaired, skipped }
}
