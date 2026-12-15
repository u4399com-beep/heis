// ============================================================
// 翻译编排层 — 多语种 × 多引擎统一入口
//
// 设计分层:
//   1. 繁体(zh-TW): OpenCC 即时简→繁转换, 无需 MT, 按章 s2tHtml/s2tText 即时完成
//      (cleaner.ts 已导出 s2tText/s2tHtml, 此处仅做薄封装与 lang 常量)
//   2. 英文(en)等真实 MT: 调用 translate-service mini-service(port 3016) 翻译,
//      结果入 Translation 表缓存(按 引擎+语种 各存一行, 互不覆盖); 同章同引擎同 lang
//      直接取库不重译。三引擎: opus(OPUS-MT 快) / hymt(HY-MT1.5-1.8B 高质量) /
//      libre(LibreTranslate 本地自托管), 效果与效率对比见 translate-compare.ts
//   3. 扩展语种(ja/ko/fr…): translate-service 内按 lang pair 加载对应模型,
//      本层只需把 lang 透传到 service, 无需改编排逻辑
//
// 翻译触发模式:
//   - 管理员批量翻译: POST /api/admin/translate/book → 遍历全书章节, 逐章调 service,
//     结果入库(异步, 不阻塞响应; 翻译进度通过 Translation.status 追踪)
//   - 前台按需翻译: GET /api/public/chapter?lang=en → 先查库, 命中即返回;
//     未命中时若 service 可用则即时翻译(长文本可能 10-30s), 不可用则返回原文 + translated=false
//   - 引擎对比: src/lib/translate-compare.ts 单章多引擎顺序翻译并落库
// ============================================================
import { db } from '@/lib/db'
import { s2tText, s2tHtml } from '@/lib/crawl/cleaner'

// ---------- 语种常量 ----------
/** 简体中文(源语言, 采集入库即为简体) */
export const LANG_ZH_CN = 'zh-CN'
/** 繁体中文(OpenCC 即时转换, 不入库) */
export const LANG_ZH_TW = 'zh-TW'
/** 英文(translate-service MT, 入库缓存) */
export const LANG_EN = 'en'

/** 支持的语种列表(前台语言切换器渲染用) */
export const SUPPORTED_LANGS = [
  { code: LANG_ZH_CN, label: '简', name: '简体中文' },
  { code: LANG_ZH_TW, label: '繁', name: '繁體中文' },
  { code: LANG_EN, label: 'EN', name: 'English' },
] as const

// ---------- 引擎常量 ----------
/** 翻译引擎(opus=OPUS-MT 快 / hymt=腾讯混元 HY-MT1.5-1.8B 高质量 / libre=LibreTranslate 自托管) */
export type TranslateEngine = 'opus' | 'hymt' | 'libre'
export const TRANSLATE_ENGINES: TranslateEngine[] = ['opus', 'hymt', 'libre']

export const ENGINE_LABELS: Record<TranslateEngine, string> = {
  opus: 'OPUS-MT',
  hymt: 'HY-MT1.5-1.8B',
  libre: 'LibreTranslate',
}

/** 引擎可用性守卫 */
export function isTranslateEngine(v: unknown): v is TranslateEngine {
  return typeof v === 'string' && (TRANSLATE_ENGINES as string[]).includes(v)
}

/** 阅读端展示优先级(同为 completed 时取优先级最高引擎的译文): 质量 hymt > libre > opus */
export const ENGINE_PREFERENCE: TranslateEngine[] = ['hymt', 'libre', 'opus']

/** 该语种是否为即时转换(不入库) */
export function isInstantLang(lang: string): boolean {
  return lang === LANG_ZH_TW
}

// ---------- translate-service 调用 ----------
export const TRANSLATE_SERVICE_URL = process.env.TRANSLATE_SERVICE_URL || 'http://127.0.0.1:3016'

/** translate-service 健康检查(供 admin 面板探测服务与各引擎可用性) */
export async function checkTranslateService(): Promise<{
  ok: boolean
  langs?: string[]
  defaultEngine?: TranslateEngine
  hymtLoaded?: boolean
  libre?: { installed: boolean; running: boolean; ready: boolean; booting: boolean; error?: string }
  error?: string
}> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 3000)
    const res = await fetch(`${TRANSLATE_SERVICE_URL}/health`, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const json = (await res.json()) as {
      ok?: boolean
      langs?: string[]
      defaultEngine?: string
      hymtLoaded?: boolean
      libre?: { installed: boolean; running: boolean; ready: boolean; booting: boolean; error?: string }
    }
    return {
      ok: !!json.ok,
      langs: json.langs,
      defaultEngine: isTranslateEngine(json.defaultEngine) ? json.defaultEngine : undefined,
      hymtLoaded: json.hymtLoaded,
      libre: json.libre,
    }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'service unreachable' }
  }
}

/** 仅卸载指定引擎不动默认引擎(translate-service /engine/unload; 对比编排引擎阶段间腾内存用) */
export async function unloadTranslateEngine(engine: TranslateEngine): Promise<void> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 30_000)
    await fetch(`${TRANSLATE_SERVICE_URL}/engine/unload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine }),
      signal: ctrl.signal,
    })
    clearTimeout(timer)
  } catch {
    // 卸载失败不影响主流程(下次翻译引擎会自行重新加载)
  }
}

/** 调用 translate-service 翻译单段文本。
 *  长文本自动分块(service 端有 maxChars 限制), 结果按序拼接。
 *  engine 缺省用 service 当前默认引擎。
 *  返回 null 表示 service 不可用或翻译失败 */
async function callTranslateService(
  text: string,
  fromLang: string,
  toLang: string,
  engine?: TranslateEngine,
): Promise<{ translated: string; ms: number } | null> {
  if (!text || !text.trim()) return { translated: text || '', ms: 0 }
  try {
    const ctrl = new AbortController()
    // 单段翻译超时 15min(LLM 引擎 hymt(CPU 1.8B)逐段翻译慢, 700字块最坏 ~4min;
    // service 端已分块, 此处只需覆盖单块最坏耗时 + 网络/排队余量)
    const timer = setTimeout(() => ctrl.abort(), 900_000)
    const res = await fetch(`${TRANSLATE_SERVICE_URL}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, from: fromLang, to: toLang, ...(engine ? { engine } : {}) }),
      signal: ctrl.signal,
    })
    clearTimeout(timer)
    if (!res.ok) return null
    const json = (await res.json()) as { translated?: string; ms?: number; error?: string }
    if (!json.translated) return null
    return { translated: json.translated, ms: typeof json.ms === 'number' ? json.ms : 0 }
  } catch {
    return null
  }
}

// ---------- 繁体即时转换(薄封装) ----------
/** 纯文本简→繁(前台书名/作者/章节标题繁体切换用) */
export function toTraditionalText(text: string | undefined | null): string {
  return s2tText(text)
}

/** HTML 简→繁(前台章节正文繁体切换用, 标签外文本转换) */
export function toTraditionalHtml(html: string | undefined | null): string {
  return s2tHtml(html)
}

// ---------- 缓存行工具 ----------
type TranslationRowLike = { engine: string; status: string; content: string }

/** 从多引擎缓存行中按 ENGINE_PREFERENCE 择优(仅 completed 且内容非空) */
export function pickPreferredRow<T extends TranslationRowLike>(rows: T[]): T | null {
  const done = rows.filter((r) => r.status === 'completed' && r.content)
  if (done.length === 0) return null
  for (const eng of ENGINE_PREFERENCE) {
    const hit = done.find((r) => r.engine === eng)
    if (hit) return hit
  }
  return done[0]
}

/** 翻译进度聚合(按书): 章节级 content 行按 引擎 去重后三态计数。
 *  engine 传参只统计该引擎; 不传则任一引擎 completed 即算已译(优先级 completed>pending>failed) */
export async function translateProgressMap(
  where: { bookId?: string },
  engine?: TranslateEngine,
): Promise<Map<string, { translated: number; pending: number; failed: number }>> {
  const grouped = await db.translation.groupBy({
    by: ['bookId', 'chapterId', 'engine', 'status'],
    where: {
      lang: LANG_EN,
      field: 'content',
      ...(where.bookId ? { bookId: where.bookId } : {}),
      ...(engine ? { engine } : {}),
    },
    _count: { _all: true },
  }).catch(() => [])

  const PRIORITY: Record<string, number> = { completed: 2, pending: 1, failed: 0 }
  const chapterBest = new Map<string, string>() // `${bookId}:${chapterId}` → best status
  for (const g of grouped) {
    const key = `${g.bookId}:${g.chapterId}`
    const prev = chapterBest.get(key)
    if (!prev || PRIORITY[g.status] > PRIORITY[prev]) chapterBest.set(key, g.status)
  }
  const byBook = new Map<string, { translated: number; pending: number; failed: number }>()
  for (const [key, status] of chapterBest) {
    const bookId = key.slice(0, key.lastIndexOf(':'))
    const cur = byBook.get(bookId) || { translated: 0, pending: 0, failed: 0 }
    if (status === 'completed') cur.translated++
    else if (status === 'pending') cur.pending++
    else cur.failed++
    byBook.set(bookId, cur)
  }
  return byBook
}

/** 标记 pending 行(防并发重复翻译; 键含引擎) */
async function markPending(
  bookId: string,
  chapterId: string,
  field: string,
  engine: TranslateEngine,
): Promise<void> {
  await db.translation.upsert({
    where: {
      bookId_chapterId_field_lang_engine: { bookId, chapterId, field, lang: LANG_EN, engine },
    },
    create: { bookId, chapterId, field, lang: LANG_EN, engine, content: '', status: 'pending' },
    update: { status: 'pending' },
  }).catch(() => {})
}

/** 写回完成态(含引擎耗时) */
async function markDone(
  bookId: string,
  chapterId: string,
  field: string,
  engine: TranslateEngine,
  content: string,
  ms: number,
): Promise<void> {
  await db.translation.upsert({
    where: {
      bookId_chapterId_field_lang_engine: { bookId, chapterId, field, lang: LANG_EN, engine },
    },
    create: { bookId, chapterId, field, lang: LANG_EN, engine, content, status: 'completed', ms },
    update: { content, status: 'completed', error: '', ms },
  }).catch(() => {})
}

/** 标记失败态 */
async function markFailed(
  bookId: string,
  chapterId: string,
  field: string,
  engine: TranslateEngine,
  error: string,
): Promise<void> {
  await db.translation.updateMany({
    where: { bookId, chapterId, field, lang: LANG_EN, engine },
    data: { status: 'failed', error },
  }).catch(() => {})
}

// ---------- 英文翻译(带 DB 缓存, 按引擎各存一行) ----------
/** 翻译单章正文。先查库(该引擎), 命中即返回; 未命中调 service 翻译并入库。
 *  service 不可用时返回 null(调用方引导用户先批量翻译) */
export async function translateChapterContent(
  bookId: string,
  chapterId: string,
  content: string,
  engine?: TranslateEngine,
): Promise<{ content: string; cached: boolean; ms: number } | null> {
  const eng = engine ?? 'hymt'

  // 查库(仅该引擎)
  const existing = await db.translation.findUnique({
    where: { bookId_chapterId_field_lang_engine: { bookId, chapterId, field: 'content', lang: LANG_EN, engine: eng } },
  }).catch(() => null)
  if (existing && existing.status === 'completed' && existing.content) {
    return { content: existing.content, cached: true, ms: existing.ms }
  }

  // 调 service 翻译
  await markPending(bookId, chapterId, 'content', eng)
  const result = await callTranslateService(content, 'zh', 'en', eng)
  if (result === null) {
    await markFailed(bookId, chapterId, 'content', eng, 'translate service unavailable or error')
    return null
  }

  await markDone(bookId, chapterId, 'content', eng, result.translated, result.ms)
  return { content: result.translated, cached: false, ms: result.ms }
}

/** 翻译单章标题(同正文流程, field='title') */
export async function translateChapterTitle(
  bookId: string,
  chapterId: string,
  title: string,
  engine?: TranslateEngine,
): Promise<string | null> {
  const eng = engine ?? 'hymt'
  const existing = await db.translation.findUnique({
    where: { bookId_chapterId_field_lang_engine: { bookId, chapterId, field: 'title', lang: LANG_EN, engine: eng } },
  }).catch(() => null)
  if (existing && existing.status === 'completed' && existing.content) return existing.content

  await markPending(bookId, chapterId, 'title', eng)
  const result = await callTranslateService(title, 'zh', 'en', eng)
  if (result === null) {
    await markFailed(bookId, chapterId, 'title', eng, 'translate service unavailable or error')
    return null
  }

  await markDone(bookId, chapterId, 'title', eng, result.translated, result.ms)
  return result.translated
}

/** 翻译书籍级字段(书名/简介)为英文 */
export async function translateBookField(
  bookId: string,
  field: 'name' | 'intro',
  text: string,
  engine?: TranslateEngine,
): Promise<string | null> {
  const eng = engine ?? 'hymt'
  const existing = await db.translation.findUnique({
    where: { bookId_chapterId_field_lang_engine: { bookId, chapterId: '', field, lang: LANG_EN, engine: eng } },
  }).catch(() => null)
  if (existing && existing.status === 'completed' && existing.content) return existing.content

  await markPending(bookId, '', field, eng)
  const result = await callTranslateService(text, 'zh', 'en', eng)
  if (result === null) {
    await markFailed(bookId, '', field, eng, 'translate service unavailable or error')
    return null
  }

  await markDone(bookId, '', field, eng, result.translated, result.ms)
  return result.translated
}

// ---------- 后台自动翻译(采集收尾时 fire-and-forget) ----------
// 进程内单例队列: 同时只翻译一本书(CPU MT 单核跑, 并发多书互相抢资源反而更慢)。
// 后续书籍入队后排队等待; 当前书翻译完毕后自动取下一本。
interface TranslateJob {
  bookId: string
  /** 试译章数(缺省全本) */
  limit?: number
  /** 翻译引擎(缺省用 service 当前默认引擎) */
  engine?: TranslateEngine
}
const translateQueue: TranslateJob[] = []
let isTranslating = false
let currentJob: TranslateJob | null = null

/** 后台自动翻译一本书: 采集收尾时由 runner 调用 / 管理端手动触发。
 *  - fire-and-forget: 不阻塞采集循环, 翻译在后台逐章进行
 *  - 队列锁: 同时只翻译一本书, 多书自动排队(防 CPU 过载)
 *  - 翻译服务不可用时静默跳过(不报错, 不阻塞)
 *  - 断点续译: 该引擎已完成的章节自动跳过(增量采集时只译新增章)
 *  - opts.limit: 只译前 N 章(试译用; 缺省全本)
 *  - opts.engine: 指定引擎(缺省用 service 默认引擎)
 *  返回 true=已入队(或已在队列中), false=翻译服务不可用已跳过 */
export async function autoTranslateBook(
  bookId: string,
  bookName?: string,
  opts?: { limit?: number; engine?: TranslateEngine },
): Promise<boolean> {
  // 翻译服务不可用 → 静默跳过(不阻塞采集)
  const svc = await checkTranslateService()
  if (!svc.ok) return false

  const engine = isTranslateEngine(opts?.engine) ? opts.engine : (svc.defaultEngine ?? 'hymt')

  // 已在队列中或正在翻译(同书同引擎) → 不重复入队
  const duplicated =
    translateQueue.some((it) => it.bookId === bookId && it.engine === engine) ||
    (isTranslating && currentJob?.bookId === bookId && currentJob?.engine === engine)
  if (duplicated) return true

  translateQueue.push({ bookId, limit: opts?.limit, engine })
  console.log(`[translate] 入队: ${bookName || bookId} (队列${translateQueue.length}, 引擎 ${engine}${opts?.limit ? `, 试译前${opts.limit}章` : ''})`)

  // 触发队列处理(如未在跑)
  if (!isTranslating) {
    void processTranslateQueue()
  }
  return true
}

/** 队列处理器: 逐本翻译, 完成一本取下一本 */
async function processTranslateQueue(): Promise<void> {
  if (isTranslating) return
  isTranslating = true
  while (translateQueue.length > 0) {
    const job = translateQueue[0]
    currentJob = job
    try {
      const book = await db.book.findUnique({
        where: { id: job.bookId },
        select: { name: true },
      }).catch(() => null)
      console.log(`[translate] 开始翻译: ${book?.name || job.bookId} (引擎 ${job.engine})${job.limit ? `(试译前${job.limit}章)` : ''}`)
      const result = await batchTranslateBook(job.bookId, { limit: job.limit, engine: job.engine })
      console.log(`[translate] 完成: ${book?.name || job.bookId} 引擎${job.engine} 总${result.total} 译${result.translated} 跳${result.skipped} 败${result.failed}`)
    } catch (e: any) {
      console.error(`[translate] 失败 ${job.bookId}:`, e?.message || e)
    } finally {
      translateQueue.shift()
      currentJob = null
    }
  }
  isTranslating = false
}

// ---------- 批量翻译(管理员手动触发 / 自动翻译队列内部调用) ----------
/** 批量翻译一本书的全部章节为英文。
 *  逐章翻译(避免并发压垮 CPU MT), 每章完成后立即入库, 支持断点续译(该引擎已完成的跳过)。
 *  opts.engine 指定引擎(缺省用 service 当前默认引擎); opts.limit 只译前 N 章(试译);
 *  返回 { total, translated, skipped, failed, engine } */
export async function batchTranslateBook(
  bookId: string,
  opts?: {
    onProgress?: (done: number, total: number) => void
    limit?: number
    engine?: TranslateEngine
  },
): Promise<{ total: number; translated: number; skipped: number; failed: number; engine: TranslateEngine }> {
  let engine = isTranslateEngine(opts?.engine) ? opts.engine : undefined
  if (!engine) {
    const svc = await checkTranslateService()
    engine = svc.defaultEngine ?? 'hymt'
  }

  const chapters = await db.chapter.findMany({
    where: { bookId, fetched: true },
    select: { id: true, title: true, content: true, storage: true, filePath: true },
    orderBy: { idx: 'asc' },
    ...(opts?.limit && opts.limit > 0 ? { take: Math.floor(opts.limit) } : {}),
  })

  // 书籍级字段(name/intro)
  const book = await db.book.findUnique({
    where: { id: bookId },
    select: { name: true, intro: true },
  }).catch(() => null)
  if (book) {
    if (book.name) await translateBookField(bookId, 'name', book.name, engine).catch(() => {})
    if (book.intro) await translateBookField(bookId, 'intro', book.intro, engine).catch(() => {})
  }

  let translated = 0
  let skipped = 0
  let failed = 0
  const total = chapters.length

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i]
    // 断点续译: 该引擎已完成的跳过
    const existing = await db.translation.findUnique({
      where: { bookId_chapterId_field_lang_engine: { bookId, chapterId: ch.id, field: 'content', lang: LANG_EN, engine } },
    }).catch(() => null)
    if (existing && existing.status === 'completed' && existing.content) {
      skipped++
      opts?.onProgress?.(i + 1, total)
      continue
    }

    // 获取正文内容(db 模式直取, txt 模式从文件读)
    let content = ch.content || ''
    if (ch.storage === 'txt' && ch.filePath) {
      const { readChapterTxt } = await import('@/lib/crawl/storage')
      const raw = await readChapterTxt(ch.filePath)
      if (raw) content = raw.split('\n').slice(1).join('\n') // 去标题行
    }
    if (!content || !content.trim()) {
      failed++
      opts?.onProgress?.(i + 1, total)
      continue
    }

    // 翻译标题
    if (ch.title) {
      await translateChapterTitle(bookId, ch.id, ch.title, engine).catch(() => {})
    }

    // 翻译正文
    const result = await translateChapterContent(bookId, ch.id, content, engine)
    if (result) {
      translated++
    } else {
      failed++
    }

    opts?.onProgress?.(i + 1, total)
  }

  return { total, translated, skipped, failed, engine }
}

/** 获取某章节的英文翻译(前台按需查库; 多引擎按 ENGINE_PREFERENCE 择优) */
export async function getChapterTranslation(
  bookId: string,
  chapterId: string,
): Promise<{ title: string | null; content: string | null; engine: string | null }> {
  const rows = await db.translation.findMany({
    where: { bookId, chapterId, lang: LANG_EN, status: 'completed' },
    select: { field: true, content: true, engine: true, status: true },
  }).catch(() => [])
  const contentRow = pickPreferredRow(rows.filter((r) => r.field === 'content'))
  const titleRow = pickPreferredRow(rows.filter((r) => r.field === 'title'))
  return {
    title: titleRow?.content || null,
    content: contentRow?.content || null,
    engine: contentRow?.engine ?? null,
  }
}

/** 获取书籍级英文翻译(name/intro; 多引擎按 ENGINE_PREFERENCE 择优) */
export async function getBookTranslation(
  bookId: string,
): Promise<{ name: string | null; intro: string | null }> {
  const rows = await db.translation.findMany({
    where: { bookId, chapterId: '', lang: LANG_EN, status: 'completed' },
    select: { field: true, content: true, engine: true, status: true },
  }).catch(() => [])
  const nameRow = pickPreferredRow(rows.filter((r) => r.field === 'name'))
  const introRow = pickPreferredRow(rows.filter((r) => r.field === 'intro'))
  return { name: nameRow?.content || null, intro: introRow?.content || null }
}
