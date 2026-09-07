// 章节批量操作: delete / markUnfetched
// 语义与单条 DELETE 对齐: txt 章节文件删除前必须 safeJoin(DATA_ROOT) 边界校验且位于 novels/ 内
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { DATA_ROOT, NOVELS_DIR } from '@/lib/crawl/storage'
import { withGuard, safeJoin } from '../../../_lib/http'
import { parseBatchBody, skipItem, type BatchSkippedItem } from '../../../_lib/batch'
import { promises as fs } from 'fs'

export async function POST(req: Request) {
  return withGuard(async () => {
    const parsed = parseBatchBody(await readBody(req), ['delete', 'markUnfetched'])
    if (!parsed.ok) return fail(parsed.message)
    const { action, ids } = parsed
    const skipped: BatchSkippedItem[] = []

    const rows = await db.chapter.findMany({
      where: { id: { in: ids } },
      select: { id: true, storage: true, filePath: true },
    })
    const found = new Set(rows.map((r) => r.id))
    for (const id of ids) {
      if (!found.has(id)) skipped.push(skipItem('章节不存在(可能已删除)'))
    }

    switch (action) {
      // ---------------- 批量删除(逐条对齐单删: txt 孤儿文件尽力清理) ----------------
      case 'delete': {
        for (const ch of rows) {
          if (ch.storage === 'txt' && ch.filePath) {
            const full = safeJoin(DATA_ROOT, ch.filePath)
            if (full && full.startsWith(NOVELS_DIR)) {
              try {
                await fs.rm(full, { force: true })
              } catch {
                /* 尽力而为 */
              }
            }
          }
        }
        const res = rows.length
          ? await db.chapter.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })
          : { count: 0 }
        return ok({ affected: res.count, skipped })
      }

      // ---------------- 批量标记未采: fetched=false + content/filePath/wordCount 清空, url 保留供重采 ----------------
      case 'markUnfetched': {
        // txt 章节文件清理(逐条 fs.rm, 尽力而为): 必须先于 DB 字段清空, 防 filePath 被置 null 后无法定位文件
        for (const ch of rows) {
          if (ch.storage === 'txt' && ch.filePath) {
            const full = safeJoin(DATA_ROOT, ch.filePath)
            if (full && full.startsWith(NOVELS_DIR)) {
              try {
                await fs.rm(full, { force: true })
              } catch {
                /* 尽力而为 */
              }
            }
          }
        }
        // DB 字段批量重置: 单 updateMany 替代原 N roundtrip(Task 12-A P2, 4-A 提出未修)
        // 并发删除的章节不会触发 P2025 — updateMany where 不命中即不写, count 反映实际写入数
        const dbIds = rows.map((r) => r.id)
        const res = dbIds.length
          ? await db.chapter.updateMany({
              where: { id: { in: dbIds } },
              data: { fetched: false, content: null, filePath: null, wordCount: 0 },
            })
          : { count: 0 }
        return ok({ affected: res.count, skipped })
      }

      default:
        return fail('无效的批量操作')
    }
  })
}
