// 成品TXT下载 — Node流式响应, 错误分支统一信封
import { db } from '@/lib/db'
import { fail } from '@/lib/api'
import { DATA_ROOT, DOWNLOADS_DIR } from '@/lib/crawl/storage'
import { createReadStream, promises as fsp } from 'fs'
import { Readable } from 'stream'
import { withGuard, str, safeJoin, validateCuid } from '../../_lib/http'

// ---------- 简易内存限流 (Task 12-A P2 + 40-B): 双层限流 ----------
// 无 Redis, 进程内 Map:
//   (1) 每书每 IP 10 分钟窗口内最多 5 次 — 防同书反复下载耗带宽
//   (2) 每 IP 10 分钟窗口内最多 30 次 — 防跨书滥用 (100 本书 × 5 = 500 次/10min 单 IP)
// 重启归零(可接受: 仅防短时滥用)。老条目懒清理 + 偶发主动扫, 防无界增长。
const RATE_LIMIT_MAX = 5 // per-book-per-ip
const IP_RATE_LIMIT_MAX = 30 // per-ip global
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000 // 10 分钟
const RATE_LIMIT_EVICT_THRESHOLD = 5000 // 条目数触发主动扫
const rateMap = new Map<string, { count: number; lastReset: number }>()

function rateLimitCheck(key: string, max: number): boolean {
  const now = Date.now()
  // 主动扫: Map 过大时清理过期项(2× 窗口外视为冷数据)
  if (rateMap.size > RATE_LIMIT_EVICT_THRESHOLD) {
    for (const [k, e] of rateMap) {
      if (now - e.lastReset > RATE_LIMIT_WINDOW_MS * 2) rateMap.delete(k)
    }
  }
  const entry = rateMap.get(key)
  if (!entry || now - entry.lastReset > RATE_LIMIT_WINDOW_MS) {
    rateMap.set(key, { count: 1, lastReset: now })
    return true
  }
  entry.count++
  return entry.count <= max
}

function clientIpOf(req: Request): string {
  // x-forwarded-for 首段(Caddy 已注入真实客户端 IP); 缺失回退 'unknown'(同 IP 共享限额)
  const xff = req.headers.get('x-forwarded-for')
  if (xff) {
    const first = xff.split(',')[0]?.trim()
    if (first) return first
  }
  return 'unknown'
}

/** RFC5987: UTF-8 文件名用 filename*=UTF-8'' 传输, 另附 ASCII 回退 */
function contentDisposition(name: string): string {
  const encoded = encodeURIComponent(name).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  const asciiFallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'download.txt'
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`
}

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const id = str(url.searchParams.get('id'), 64).trim()
    // book=<bookId>: 前台书籍页"TXT 下载"按书取最新已完成成品
    // (原先传 book.id 走 ?id= 任务通道, 永远查不到任务 → 恒 404 死链)
    const bookId = str(url.searchParams.get('book'), 64).trim()
    if (!id && !bookId) return fail('缺少id')
    // cuid 早退: 防任意字符串打 DB findUnique(探测/DoS 面)
    if (id && !validateCuid(id)) return fail('文件不存在或未生成完毕', 404)
    if (bookId && !validateCuid(bookId)) return fail('文件不存在或未生成完毕', 404)

    const job = bookId
      ? await db.downloadJob.findFirst({
          where: { bookId, status: 'done', filePath: { not: null } },
          orderBy: { createdAt: 'desc' },
          include: { book: true },
        })
      : await db.downloadJob.findUnique({ where: { id }, include: { book: true } })
    if (!job || job.status !== 'done' || !job.filePath) {
      return fail('文件不存在或未生成完毕', 404)
    }
    // 路径穿越防护: filePath 仅允许落在 data/downloads/ 内
    const full = safeJoin(DATA_ROOT, job.filePath)
    if (!full || !full.startsWith(DOWNLOADS_DIR)) {
      return fail('文件路径非法', 400)
    }

    // 双层限流(40-B): 每书每 IP 5 次 + 每 IP 全局 30 次 / 10min, 防跨书滥用耗带宽
    const ip = clientIpOf(req)
    const rlKey = `${job.bookId}:${ip}`
    if (!rateLimitCheck(rlKey, RATE_LIMIT_MAX)) {
      return fail('该书下载过于频繁, 请稍后再试', 429)
    }
    const ipKey = `ip:${ip}`
    if (!rateLimitCheck(ipKey, IP_RATE_LIMIT_MAX)) {
      return fail('下载过于频繁, 请稍后再试', 429)
    }

    let stat
    try {
      stat = await fsp.stat(full)
      if (!stat.isFile()) throw new Error('not a file')
    } catch {
      return fail('文件不存在或已被清理', 404)
    }

    // Node 可读流 → Web 流; 出错时销毁防资源泄漏
    const nodeStream = createReadStream(full)
    nodeStream.on('error', (e) => {
      console.error('[api] download stream error:', e?.message)
      nodeStream.destroy()
    })
    const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>

    const fileName = `${job.book?.name || 'book'}_下载版.txt`
    return new Response(webStream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': contentDisposition(fileName),
        'Content-Length': String(stat.size),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
