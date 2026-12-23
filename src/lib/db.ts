// ============================================================
// Prisma SQLite 客户端(进程内单例, dev 热重载复用防连接耗尽)
// ============================================================
import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  /** WAL 启用结果去重: dev 热重载多次 import 只跑一次 */
  sqlitePragma?: Promise<void>
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

// SQLite 并发增强: journal_mode 默认 delete(写锁全库), 采集批量写入期间前台读请求
// 只能排队等 busy_timeout, 高并发下易 SQLITE_BUSY。WAL 允许"一写多读"并发, 采集与
// 前台浏览互不阻塞; journal_mode 是库级持久设置(写入库文件头), 启用一次即长期生效,
// 后续所有连接(含 Prisma 连接池)自动继承。失败静默降级(非 SQLite 环境不影响主流程)。
if (!globalForPrisma.sqlitePragma) {
  globalForPrisma.sqlitePragma = (async () => {
    try {
      // PRAGMA 赋值语句返回当前值结果行(journal_mode/busy_timeout 皆如此),
      // $executeRaw 会因"返回了结果"报错, 统一用 queryRaw; 幂等设置, 重复执行无副作用
      await db.$queryRawUnsafe('PRAGMA journal_mode=WAL')
      await db.$queryRawUnsafe('PRAGMA busy_timeout=5000')
    } catch (e) {
      console.warn('[db] SQLite WAL 启用跳过:', e instanceof Error ? e.message.slice(0, 120) : String(e))
    }
  })()
}
