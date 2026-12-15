// ============================================================
// 翻译编排层 — 多语种翻译统一入口
//
// 设计分层:
//   1. 繁体(zh-TW): OpenCC 即时简→繁转换, 无需 MT, 按章 s2tHtml/s2tText 即时完成
//      (cleaner.ts 已导出 s2tText/s2tHtml, 此处仅做薄封装与 lang 常量)
//   2. 英文(en)等真实 MT: 调用 translate-service mini-service(port 3015) 翻译,
//      结果入 Translation 表缓存; 下次同章同 lang 直接取库不重译
//   3. 扩展语种(ja/ko/fr…): translate-service 内按 lang pair 加载对应 OPUS-MT 模型,
//      本层只需把 lang 透传到 service, 无需改编排逻辑
//
// 翻译触发模式:
//   - 管理员批量翻译: POST /api/admin/translate/book → 遍历全书章节, 逐章调 service,
//     结果入库(异步, 不阻塞响应; 翻译进度通过 Translation.status 追踪)
//   - 前台按需翻译: GET /api/public/translate?chapterId=…&lang=en → 先查库, 命中即返回;
//     未命中时若 service 可用则即时翻译(长文本可能 10-30s), 不可用则返回 404 引导用户
//     先触发批量翻译
// ============================================================
import { db } from '@/lib/db'
import { s2tText, s2tHtml } from '@/lib/crawl/cleaner'

// ---------- 语种常量 ----------
/** 简体中文(源语言, 采集入库即为简体) */
export const LANG_ZH_CN = 'zh-CN'
/** 繁体中文(OpenCC 即时转换, 不入库) */
export const LANG_ZH_TW = 'zh-TW'
/** 英文(translate-service OPUS-MT, 入库缓存) */
export const LANG_EN = 'en'

/** 支持的语种列表(前台语言切换器渲染用) */
export const SUPPORTED_LANGS = [
  { code: LANG_ZH_CN, label: '简', name: '简体中文' },
  { code: LANG_ZH_TW, label: '繁', name: '繁體中文' },
  { code: LANG_EN, label: 'EN', name: 'English' },
] as const

/** 该语种是否为即时转换(不入库) */
export function isInstantLang(lang: string): boolean {
  return lang === LANG_ZH_TW
}

// ---------- translate-service 调用 ----------
export const TRANSLATE_SERVICE_URL = process.env.TRANSLATE_SERVICE_URL || 'http://127.0.0.1:3016'

/** translate-service 健康检查(供 admin 面板探测服务是否可用) */
export async function checkTranslateService(): Promise<{ ok: boolean; langs?: string[]; error?: string }> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 3000)
    const res = await fetch(`${TRANSLATE_SERVICE_URL}/health`, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const json = (await res.json()) as { ok: boolean; langs?: string[] }
    return { ok: true, langs: json.langs }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'service unreachable' }
  }
}

/** 调用 translate-service 翻译单段文本。
 *  长文本自动分块(service 端有 maxChars 限制), 结果按序拼接。
 *  返回 null 表示 service 不可用或翻译失败 */
async function callTranslateService(text: string, fromLang: string, toLang: string): Promise<string | null> {
  if (!text || !text.trim()) return text || ''
  try {
    const ctrl = new AbortController()
    // 单段翻译超时 15min(LLM 引擎 hymt(CPU 1.8B)逐段翻译慢, 700字块最坏 ~4min;
    // service 端已分块, 此处只需覆盖单块最坏耗时 + 网络/排队余量)
    const timer = setTimeout(() => ctrl.abort(), 900_000)
    const res = await fetch(`${TRANSLATE_SERVICE_URL}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, from: fromLang, to: toLang }),
      signal: ctrl.signal,
    })
    clearTimeout(timer)
    if (!res.ok) return null
    const json = (await res.json()) as { translated?: string; error?: string }
    return json.translated || null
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

// ---------- 英文翻译(带 DB 缓存) ----------
/** 翻译单章正文为英文。先查库, 命中即返回; 未命中调 service 翻译并入库。
 *  service 不可用时返回 null(调用方引导用户先批量翻译) */
export async function translateChapterContent(
  bookId: string,
  chapterId: string,
  content: string,
): Promise<{ content: string; cached: boolean } | null> {
  // 查库
  const existing = await db.translation.findUnique({
    where: { bookId_chapterId_field_lang: { bookId, chapterId, field: 'content', lang: LANG_EN } },
  }).catch(() => null)
  if (existing && existing.status === 'completed' && existing.content) {
    return { content: existing.content, cached: true }
  }

  // 调 service 翻译
  const translated = await callTranslateService(content, 'zh', 'en')
  if (translated === null) return null

  // 入库(upsert: pending 行覆盖, completed 行更新)
  await db.translation.upsert({
    where: { bookId_chapterId_field_lang: { bookId, chapterId, field: 'content', lang: LANG_EN } },
    create: { bookId, chapterId, field: 'content', lang: LANG_EN, content: translated, status: 'completed' },
    update: { content: translated, status: 'completed', error: '' },
  }).catch(() => {})

  return { content: translated, cached: false }
}

/** 翻译单章标题为英文(同正文流程, field='title') */
export async function translateChapterTitle(
  bookId: string,
  chapterId: string,
  title: string,
): Promise<string | null> {
  const existing = await db.translation.findUnique({
    where: { bookId_chapterId_field_lang: { bookId, chapterId, field: 'title', lang: LANG_EN } },
  }).catch(() => null)
  if (existing && existing.status === 'completed' && existing.content) return existing.content

  const translated = await callTranslateService(title, 'zh', 'en')
  if (translated === null) return null

  await db.translation.upsert({
    where: { bookId_chapterId_field_lang: { bookId, chapterId, field: 'title', lang: LANG_EN } },
    create: { bookId, chapterId, field: 'title', lang: LANG_EN, content: translated, status: 'completed' },
    update: { content: translated, status: 'completed', error: '' },
  }).catch(() => {})

  return translated
}

/** 翻译书籍级字段(书名/简介)为英文 */
export async function translateBookField(
  bookId: string,
  field: 'name' | 'intro',
  text: string,
): Promise<string | null> {
  const existing = await db.translation.findUnique({
    where: { bookId_chapterId_field_lang: { bookId, chapterId: '', field, lang: LANG_EN } },
  }).catch(() => null)
  if (existing && existing.status === 'completed' && existing.content) return existing.content

  const translated = await callTranslateService(text, 'zh', 'en')
  if (translated === null) return null

  await db.translation.upsert({
    where: { bookId_chapterId_field_lang: { bookId, chapterId: '', field, lang: LANG_EN } },
    create: { bookId, chapterId: '', field, lang: LANG_EN, content: translated, status: 'completed' },
    update: { content: translated, status: 'completed', error: '' },
  }).catch(() => {})

  return translated
}

// ---------- 后台自动翻译(采集收尾时 fire-and-forget) ----------
// 进程内单例队列: 同时只翻译一本书(CPU MT 单核跑, 并发多书互相抢资源反而更慢)。
// 后续书籍入队后排队等待; 当前书翻译完毕后自动取下一本。
interface TranslateJob {
  bookId: string
  /** 试译章数(缺省全本) */
  limit?: number
}
const translateQueue: TranslateJob[] = []
let isTranslating = false
let currentJob: TranslateJob | null = null

/** 后台自动翻译一本书: 采集收尾时由 runner 调用 / 管理端手动触发。
 *  - fire-and-forget: 不阻塞采集循环, 翻译在后台逐章进行
 *  - 队列锁: 同时只翻译一本书, 多书自动排队(防 CPU 过载)
 *  - 翻译服务不可用时静默跳过(不报错, 不阻塞)
 *  - 断点续译: 已完成的章节自动跳过(增量采集时只译新增章)
 *  - opts.limit: 只译前 N 章(试译用; 缺省全本)
 *  返回 true=已入队(或已在队列中), false=翻译服务不可用已跳过 */
export async function autoTranslateBook(bookId: string, bookName?: string, opts?: { limit?: number }): Promise<boolean> {
  // 翻译服务不可用 → 静默跳过(不阻塞采集)
  const svc = await checkTranslateService()
  if (!svc.ok) return false

  // 已在队列中或正在翻译 → 不重复入队
  if (translateQueue.some((it) => it.bookId === bookId) || isTranslating && currentJob?.bookId === bookId) return true

  translateQueue.push({ bookId, limit: opts?.limit })
  console.log(`[translate] 入队: ${bookName || bookId} (队列${translateQueue.length}${opts?.limit ? `, 试译前${opts.limit}章` : ''})`)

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
      console.log(`[translate] 开始翻译: ${book?.name || job.bookId}${job.limit ? `(试译前${job.limit}章)` : ''}`)
      const result = await batchTranslateBook(job.bookId, { limit: job.limit })
      console.log(`[translate] 完成: ${book?.name || job.bookId} 总${result.total} 译${result.translated} 跳${result.skipped} 败${result.failed}`)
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
 *  逐章翻译(避免并发压垮 CPU MT), 每章完成后立即入库, 支持断点续译(已完成的跳过)。
 *  opts.limit 只译前 N 章(试译); 返回 { total, translated, skipped, failed } */
export async function batchTranslateBook(
  bookId: string,
  opts?: { onProgress?: (done: number, total: number) => void; limit?: number },
): Promise<{ total: number; translated: number; skipped: number; failed: number }> {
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
    if (book.name) await translateBookField(bookId, 'name', book.name).catch(() => {})
    if (book.intro) await translateBookField(bookId, 'intro', book.intro).catch(() => {})
  }

  let translated = 0
  let skipped = 0
  let failed = 0
  const total = chapters.length

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i]
    // 断点续译: 已完成的跳过
    const existing = await db.translation.findUnique({
      where: { bookId_chapterId_field_lang: { bookId, chapterId: ch.id, field: 'content', lang: LANG_EN } },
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

    // 标记 pending(防并发重复翻译)
    await db.translation.upsert({
      where: { bookId_chapterId_field_lang: { bookId, chapterId: ch.id, field: 'content', lang: LANG_EN } },
      create: { bookId, chapterId: ch.id, field: 'content', lang: LANG_EN, content: '', status: 'pending' },
      update: { status: 'pending' },
    }).catch(() => {})

    // 翻译标题
    if (ch.title) {
      await translateChapterTitle(bookId, ch.id, ch.title).catch(() => {})
    }

    // 翻译正文
    const result = await translateChapterContent(bookId, ch.id, content)
    if (result) {
      translated++
    } else {
      failed++
      // 标记 failed
      await db.translation.updateMany({
        where: { bookId, chapterId: ch.id, field: 'content', lang: LANG_EN },
        data: { status: 'failed', error: 'translate service unavailable or error' },
      }).catch(() => {})
    }

    opts?.onProgress?.(i + 1, total)
  }

  return { total, translated, skipped, failed }
}

/** 获取某章节的英文翻译(前台按需查库) */
export async function getChapterTranslation(
  bookId: string,
  chapterId: string,
): Promise<{ title: string | null; content: string | null }> {
  const rows = await db.translation.findMany({
    where: { bookId, chapterId, lang: LANG_EN, status: 'completed' },
    select: { field: true, content: true },
  }).catch(() => [])
  const title = rows.find((r) => r.field === 'title')?.content || null
  const content = rows.find((r) => r.field === 'content')?.content || null
  return { title, content }
}

/** 获取书籍级英文翻译(name/intro) */
export async function getBookTranslation(
  bookId: string,
): Promise<{ name: string | null; intro: string | null }> {
  const rows = await db.translation.findMany({
    where: { bookId, chapterId: '', lang: LANG_EN, status: 'completed' },
    select: { field: true, content: true },
  }).catch(() => [])
  const name = rows.find((r) => r.field === 'name')?.content || null
  const intro = rows.find((r) => r.field === 'intro')?.content || null
  return { name, intro }
}
