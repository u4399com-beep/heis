// 数据清洗管理 — 全局噪声模式(adPatterns)增删改 + 扫描 + 一键清洗
// 模式存 Setting 表(key=cleanPatterns), 清洗时传入 cleanContentHtml 的 adPatterns
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { withGuard } from '../../_lib/http'
import { cleanContentHtml } from '@/lib/crawl/cleaner'

const SETTING_KEY = 'cleanPatterns'

// 默认噪声模式(与 cleaner DEFAULT_CLEAN_CONFIG.adPatterns 同口径, 供用户参考/恢复)
const DEFAULT_PATTERNS = [
  '(www\\.)?blqiuge\\.cc',
  '笔趣阁',
  '请记住本书首发域名',
  '手机版阅读网址',
  'm\\.blqiuge\\.cc',
  '后面还有\\d+个字内容被隐藏了',
  '本章未完.*?点击下一页继续阅读',
  '：。手机',
]

function readPatterns(): Promise<string[]> {
  return db.setting.findUnique({ where: { key: SETTING_KEY } }).then((r) => {
    if (!r) return DEFAULT_PATTERNS
    try {
      const v = JSON.parse(r.value)
      return Array.isArray(v) ? v.filter((s) => typeof s === 'string') : DEFAULT_PATTERNS
    } catch { return DEFAULT_PATTERNS }
  })
}

async function writePatterns(pats: string[]) {
  const clean = pats.filter((s) => typeof s === 'string' && s.length > 0 && s.length <= 300).slice(0, 100)
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    create: { key: SETTING_KEY, value: JSON.stringify(clean) },
    update: { value: JSON.stringify(clean) },
  })
  return clean
}

// 扫描: 返回含噪声的章节数 + 样本
async function scan(patterns: string[], bookIdFilter?: string, sampleLimit = 12) {
  const regexes: RegExp[] = []
  for (const p of patterns) {
    if (p && p.length <= 300 && !/[+*]\s*\)\s*[+*{]/.test(p)) {
      try { regexes.push(new RegExp(p, 'gi')) } catch { /* skip invalid */ }
    }
  }
  const residualRe = /<p[^>]*>\s*(?:https?:\/\/?|www\.[\w-]+(?:\.[\w-]+)+(?:\/\S*)?|\/[\w\/]+\.(?:html?|php|asp|jsp)|\/book\/\d+\/\d+\.html|\/\d+\.html|[：。、,.！!？?；;：\s]|m\.|手机)*\s*<\/p>/gi

  const books = bookIdFilter
    ? await db.book.findMany({ where: { id: bookIdFilter }, select: { id: true, name: true } })
    : await db.book.findMany({ select: { id: true, name: true } })

  let total = 0, dirty = 0
  const samples: { book: string; idx: number; snippet: string }[] = []
  for (const b of books) {
    const chs = await db.chapter.findMany({ where: { bookId: b.id, NOT: { content: null } }, select: { idx: true, content: true }, orderBy: { idx: 'asc' } })
    for (const c of chs) {
      total++
      const content = c.content || ''
      let isDirty = false
      residualRe.lastIndex = 0
      if (residualRe.test(content)) isDirty = true
      if (!isDirty) {
        for (const re of regexes) {
          re.lastIndex = 0
          if (re.test(content)) { isDirty = true; break }
        }
      }
      if (!isDirty && /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(content)) isDirty = true
      if (isDirty) {
        dirty++
        if (samples.length < sampleLimit) {
          samples.push({ book: b.name, idx: c.idx, snippet: content.slice(-90).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() })
        }
      }
    }
  }
  return { total, dirty, samples }
}

// 清洗: 对全库/指定书重跑 cleanContentHtml(含用户 adPatterns)
async function runClean(patterns: string[], bookIdFilter?: string) {
  const books = bookIdFilter
    ? await db.book.findMany({ where: { id: bookIdFilter }, select: { id: true, name: true } })
    : await db.book.findMany({ select: { id: true, name: true } })
  let scanned = 0, cleaned = 0, unchanged = 0, skipped = 0
  for (const b of books) {
    const chs = await db.chapter.findMany({ where: { bookId: b.id }, select: { id: true, content: true } })
    const updates: { id: string; content: string }[] = []
    for (const c of chs) {
      scanned++
      if (c.content == null) { skipped++; continue }
      const before = c.content
      const after = cleanContentHtml(before, { adPatterns: patterns })
      if (after === before) { unchanged++; continue }
      cleaned++
      updates.push({ id: c.id, content: after })
    }
    if (updates.length) {
      // 回调形式 $transaction 支持 timeout 选项(数组重载仅支持 isolationLevel)
      await db.$transaction(
        async (tx) => {
          for (const u of updates) {
            await tx.chapter.update({ where: { id: u.id }, data: { content: u.content } })
          }
        },
        { timeout: 60000 },
      )
    }
  }
  return { scanned, cleaned, unchanged, skipped }
}

export async function GET() {
  return withGuard(async () => {
    const patterns = await readPatterns()
    return ok({ patterns, defaults: DEFAULT_PATTERNS })
  })
}

export async function PUT(req: Request) {
  return withGuard(async () => {
    const body = await readBody<{ patterns?: string[] }>(req)
    if (!Array.isArray(body.patterns)) return fail('patterns 必须是数组')
    const clean = await writePatterns(body.patterns)
    return ok({ patterns: clean })
  })
}

export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody<{ action: 'scan' | 'run'; patterns?: string[]; bookId?: string; limit?: number }>(req)
    const patterns = Array.isArray(body.patterns) ? body.patterns : await readPatterns()
    if (body.action === 'scan') {
      const result = await scan(patterns, body.bookId, body.limit ?? 12)
      return ok(result)
    }
    if (body.action === 'run') {
      const result = await runClean(patterns, body.bookId)
      return ok(result)
    }
    return fail('action 必须是 scan 或 run')
  })
}
