#!/usr/bin/env bun
// aaawz v3 规则端到端验证(独立 runner 直驱, 不依赖 dev server admin 路由编译):
//   书名任务 → POST 搜索发现书籍 → api-info 元信息(含 fullflag→完结) → 目录(动态字体映射)
//   → 正文采集(响应独立字体映射) → DB 落库质量核验
// 用法: bun scripts/e2e-aaawz-task.ts [书名] [--keep]
//   --keep 保留任务行(默认跑完删除)
import { db } from '../src/lib/db'
import { TaskRunner } from '../src/lib/crawl/runner'

const KEYWORD = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '十日终焉'
const KEEP = process.argv.includes('--keep')
const RULE_NAME = 'AAA小说(www.aaawz.cc)·首页列表采集'
const TASK_NAME = `e2e-aaawz-${Date.now()}`

async function main() {
  const rule = await db.rule.findFirst({ where: { name: RULE_NAME } })
  if (!rule) throw new Error(`规则不存在: ${RULE_NAME}`)

  // 清理同书旧数据(e2e 可重复)
  const oldBook = await db.book.findFirst({ where: { name: KEYWORD, sourceRuleId: rule.id } })
  if (oldBook) {
    await db.chapter.deleteMany({ where: { bookId: oldBook.id } })
    await db.book.delete({ where: { id: oldBook.id } })
    console.log(`清理旧书: 《${oldBook.name}》`)
  }
  // 清理上一轮僵尸任务(脚本异常退出遗留的 running 行)
  const zombies = await db.task.findMany({ where: { name: { startsWith: 'e2e-aaawz-' }, status: { in: ['running', 'pending', 'paused'] } } })
  for (const z of zombies) {
    await db.taskLog.deleteMany({ where: { taskId: z.id } }).catch(() => {})
    await db.task.delete({ where: { id: z.id } }).catch(() => {})
    console.log(`清理僵尸任务: ${z.name}`)
  }

  const task = await db.task.create({
    data: {
      name: TASK_NAME, ruleId: rule.id, mode: 'single', bookUrl: KEYWORD,
      listUrl: '', listStart: 1, listEnd: 1, bookStart: 0, bookEnd: 0,
      recrawlMode: 'incremental', storageMode: 'db',
      threadMin: 1, threadMax: 2, intervalMin: 800, intervalMax: 1600,
      smartCategory: true, smartComplete: true, autoSuggest: false,
    },
  })
  console.log(`任务创建: ${task.id} (${TASK_NAME}) bookUrl=书名"${KEYWORD}"`)

  const start = await TaskRunner.instance.control(task.id, 'start')
  console.log('启动:', JSON.stringify(start))

  // 轮询直至终态或采够核验样本(上限 12 分钟; 1496 章全量采太久, 采够 STOP_AFTER
  // 章即 stop, 只验全链路正确性)
  const STOP_AFTER = 20
  const DEADLINE = Date.now() + 12 * 60_000
  let lastAt = new Date(0)
  let status = 'pending'
  let stoppedForSample = false
  while (Date.now() < DEADLINE) {
    await new Promise((r) => setTimeout(r, 6000))
    const t = await db.task.findUnique({ where: { id: task.id } })
    status = t?.status || 'pending'
    const logs = await db.taskLog.findMany({
      where: { taskId: task.id, createdAt: { gt: lastAt } },
      orderBy: { createdAt: 'asc' }, take: 200,
    })
    for (const l of logs) {
      if (l.createdAt > lastAt) lastAt = l.createdAt
      console.log(`  [${l.level}] ${(l.message || '').slice(0, 150)}`)
    }
    if (['done', 'error', 'stopped'].includes(status)) break
    // 样本够了: 停任务提前验收(Phase B 章节队列长, 全量采集耗时无必要)
    const okCount = await db.chapter.count({
      where: { book: { sourceRuleId: rule.id }, contentStatus: 'ok', contentLength: { gt: 300 } },
    })
    if (okCount >= STOP_AFTER && !stoppedForSample) {
      stoppedForSample = true
      console.log(`\n(样本已采 ${okCount} 章, 提前停止验收…)`)
      await TaskRunner.instance.control(task.id, 'stop')
    }
  }

  const fin = await db.task.findUnique({ where: { id: task.id } })
  console.log(`\n终态: ${status} | stats: ${(fin?.stats || '').slice(0, 200)}`)

  // ---- DB 质量核验 ----
  const book = await db.book.findFirst({ where: { sourceRuleId: rule.id, sourceUrl: { contains: 'aaawz' } } })
  if (!book) {
    console.log('❌ 未发现 aaawz 书籍入库')
    process.exitCode = 1
  } else {
    const chapCount = await db.chapter.count({ where: { bookId: book.id } })
    const sample = await db.chapter.findMany({
      where: { bookId: book.id, idx: { lte: 3 } }, orderBy: { idx: 'asc' }, take: 3,
      select: { idx: true, title: true, content: true, fetched: true },
    })
    console.log(`\n===== 入库核验 =====`)
    console.log(`书名: 《${book.name}》 作者: ${book.author}`)
    console.log(`状态: ${book.status} (期望 completed: 十日终焉已完结)`)
    console.log(`封面: ${book.cover ? '有(' + book.cover.slice(0, 50) + ')' : '无'}`)
    console.log(`分类: ${book.categoryId || '-'} | 章节: ${chapCount}`)
    console.log(`lastChapter: ${(book.latestChapter || '').slice(0, 40)}`)
    let contentOk = 0
    for (const c of sample) {
      const plain = (c.content || '').replace(/<[^>]+>/g, '')
      const common = (plain.match(/[\u4e00-\u9fff]/g) || []).length
      const first30 = plain.replace(/\s+/g, ' ').slice(0, 50)
      const titleOk = /^第\d+章/.test(c.title)
      if (titleOk && common > 200) contentOk++
      console.log(`  第${c.idx}章 [${titleOk ? '标题OK' : '标题异'}:${c.title.slice(0, 24)}] 长度:${plain.length} CJK:${common} | ${first30}`)
    }
    console.log(contentOk > 0 ? '\n✅ 端到端验证通过(标题模式+正文质量达标)' : '\n⚠️ 需人工复核(标题/正文质量)')
  }

  if (!KEEP) {
    await db.taskLog.deleteMany({ where: { taskId: task.id } }).catch(() => {})
    await db.task.delete({ where: { id: task.id } }).catch(() => {})
    console.log('(任务行已清理, --keep 可保留)')
  }
  process.exit(process.exitCode || 0)
}

main().catch((e) => { console.error('E2E FAIL:', e); process.exit(1) })
