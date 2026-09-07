// 统计
import { db } from '@/lib/db'
import { ok } from '@/lib/api'
// Task 12-A P2: recoverOnBoot 移到 runner.ts 模块加载即触发(本文件不再懒调用)。
// 仍导入 runner.ts 触发其模块加载(连带模块级 recoverOnBoot 启动恢复), 与原 stats
// GET 触发时机保持等价(打开管理面板 = 首个 stats 请求 → 加载 stats/route → 加载 runner)。
import '@/lib/crawl/runner'
import { withGuard } from '../../_lib/http'

export async function GET() {
  return withGuard(async () => {
    const [books, chapters, rules, tasks, runningTasks, sites, tags, downloads] = await Promise.all([
      db.book.count(),
      db.chapter.count(),
      db.rule.count(),
      db.task.count(),
      db.task.count({ where: { status: { in: ['running', 'paused'] } } }),
      db.site.count(),
      db.bookTag.count(),
      db.downloadJob.count(),
    ])
    const wordAgg = await db.chapter.aggregate({ _sum: { wordCount: true } })
    const recentTasks = await db.task.findMany({ orderBy: { updatedAt: 'desc' }, take: 6, include: { rule: { select: { name: true } } } })
    const recentBooks = await db.book.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 6,
      select: { id: true, name: true, author: true, cover: true, status: true, updatedAt: true, _count: { select: { chapters: true } } },
    })
    const categories = await db.category.findMany({
      select: { id: true, name: true, _count: { select: { books: true } } },
      orderBy: { sortOrder: 'asc' },
    })
    return ok({
      books, chapters, rules, tasks, runningTasks, sites, tags, downloads,
      totalWords: wordAgg._sum.wordCount || 0,
      recentTasks, recentBooks, categories,
    })
  })
}
