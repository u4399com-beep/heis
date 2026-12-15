// ============================================================
// 引擎对比编排 — 单章多引擎顺序翻译, 同内容同条件横向对比效果与效率
//
// 动机: 三引擎(opus/libre/hymt)各有优劣, 管理端需要一个"同章同文"的对照实验:
//   - 效果(质量): 同一章原文 → 各引擎译文并排展示, 人工评判流畅度/专名/漏译
//   - 效率(速度): 每引擎记录 service 返回耗时 ms 与产出字速(字/秒)
//
// 执行模型(4GB 内存机约束):
//   - 进程内单例任务, 同一时刻只跑一个对比任务(409 拒绝并发)
//   - 引擎按固定顺序串行: opus(秒级) → libre(秒级~十秒级) → hymt(分钟级, 放最后
//     让用户先看到前两个结果)
//   - 每个引擎阶段结束后调 service /engine/unload 卸载该引擎(opus 清管线 /
//     libre 杀 Python 进程 / hymt 释放 2GB 模型), 保证下一阶段内存充足
//   - 断点复用: 库内该引擎已有完成译文时直接复用(cached 标记), 不重复烧 CPU;
//     force=true 可强制重译覆盖
//
// 译文落库: 与批量翻译同一存储契约(Translation 表, 引擎+语种各一行, 含 ms)
// ============================================================
import { db } from '@/lib/db'
import {
  TranslateEngine,
  TRANSLATE_ENGINES,
  translateChapterTitle,
  translateChapterContent,
  unloadTranslateEngine,
} from '@/lib/translate'

// ---------- 结果与任务结构 ----------
export interface CompareEngineResult {
  engine: TranslateEngine
  // pending(排队) | running(翻译中) | completed | failed
  status: 'pending' | 'running' | 'completed' | 'failed'
  title: string
  content: string
  /** service 实测耗时毫秒(标题+正文合计) */
  ms: number
  /** 译文正文字符数(去标签后) */
  chars: number
  /** 产出字速(字/秒) = chars / (ms/1000) */
  charRate: number
  /** 库内已有译文直接复用(未实际重译) */
  cached: boolean
  error: string
}

export interface CompareJob {
  chapterId: string
  bookId: string
  bookName: string
  chapterIdx: number
  chapterTitle: string
  /** 原文(HTML, 前端展示时剥标签) */
  srcContent: string
  /** 原文字符数(去标签后) */
  srcChars: number
  engines: TranslateEngine[]
  results: CompareEngineResult[]
  // running | completed
  status: 'running' | 'completed'
  startedAt: string
  finishedAt?: string
  error?: string
}

// ---------- 进程内单例任务 ----------
let current: CompareJob | null = null

export function getCompareJob(): CompareJob | null {
  return current
}

function plainLen(html: string): number {
  return html.replace(/<[^>]+>/g, '').replace(/\s+/g, '').length
}

/** 引擎执行顺序: 快引擎先跑(opus → libre), 慢引擎(hymt)压轴让用户尽早看到结果 */
function orderEngines(engines: TranslateEngine[]): TranslateEngine[] {
  const order: TranslateEngine[] = ['opus', 'libre', 'hymt']
  return order.filter((e) => engines.includes(e))
}

/** 启动对比任务(fire-and-forget)。
 *  返回 { ok:true, job } 或 { ok:false, error } */
export async function startCompareJob(
  chapterId: string,
  engines: TranslateEngine[],
  force = false,
): Promise<{ ok: true; job: CompareJob } | { ok: false; error: string }> {
  const list = orderEngines(engines.filter((e) => (TRANSLATE_ENGINES as string[]).includes(e)))
  if (list.length === 0) return { ok: false, error: '未指定有效引擎' }
  if (current && current.status === 'running') {
    return { ok: false, error: '已有对比任务在运行, 请等待完成后再试' }
  }

  const chapter = await db.chapter.findUnique({
    where: { id: chapterId },
    select: { id: true, bookId: true, idx: true, title: true, content: true, storage: true, filePath: true },
  }).catch(() => null)
  if (!chapter) return { ok: false, error: '章节不存在' }

  let srcContent = chapter.content || ''
  if (chapter.storage === 'txt' && chapter.filePath) {
    const { readChapterTxt } = await import('@/lib/crawl/storage')
    const raw = await readChapterTxt(chapter.filePath)
    if (raw) srcContent = raw.split('\n').slice(1).join('\n')
  }
  if (!srcContent.trim()) return { ok: false, error: '该章节无正文, 无法对比' }

  const book = await db.book.findUnique({
    where: { id: chapter.bookId },
    select: { name: true },
  }).catch(() => null)

  const job: CompareJob = {
    chapterId: chapter.id,
    bookId: chapter.bookId,
    bookName: book?.name || '',
    chapterIdx: chapter.idx,
    chapterTitle: chapter.title,
    srcContent,
    srcChars: plainLen(srcContent),
    engines: list,
    results: list.map((engine) => ({
      engine,
      status: 'pending',
      title: '',
      content: '',
      ms: 0,
      chars: 0,
      charRate: 0,
      cached: false,
      error: '',
    })),
    status: 'running',
    startedAt: new Date().toISOString(),
  }
  current = job
  void runCompareJob(job, force).catch((e: any) => {
    job.status = 'completed'
    job.error = e?.message || String(e)
    job.finishedAt = new Date().toISOString()
  })
  return { ok: true, job }
}

/** 任务主体: 逐引擎顺序翻译 + 阶段间卸载 */
async function runCompareJob(job: CompareJob, force: boolean): Promise<void> {
  for (const result of job.results) {
    const engine = result.engine
    result.status = 'running'
    try {
      // 复用断点: 该引擎已完成 → 直接取库(不烧 CPU)
      if (!force) {
        const rows = await db.translation.findMany({
          where: { bookId: job.bookId, chapterId: job.chapterId, lang: 'en', engine, status: 'completed' },
          select: { field: true, content: true, ms: true },
        }).catch(() => [])
        const contentRow = rows.find((r) => r.field === 'content' && r.content)
        const titleRow = rows.find((r) => r.field === 'title' && r.content)
        if (contentRow) {
          result.content = contentRow.content
          result.title = titleRow?.content || ''
          result.ms = contentRow.ms || 0
          result.chars = plainLen(contentRow.content)
          result.charRate = result.ms > 0 ? Math.round((result.chars / (result.ms / 1000)) * 10) / 10 : 0
          result.cached = true
          result.status = 'completed'
          continue
        }
      }

      // 标题 + 正文 (engine 固定传入; 单段 service 端分块, 总耗时 = ms 累计)
      let totalMs = 0
      const title = job.chapterTitle
        ? await translateChapterTitle(job.bookId, job.chapterId, job.chapterTitle, engine)
        : ''
      const content = await translateChapterContent(job.bookId, job.chapterId, job.srcContent, engine)
      if (!content) {
        throw new Error('翻译失败: service 不可用或引擎报错(查看 translate-service 日志)')
      }
      // 标题耗时补齐: 标题行 ms 不好单独取, 粗略用 totalMs(正文 ms 为主, 标题占比极小)
      const titleRowMs = await db.translation.findFirst({
        where: { bookId: job.bookId, chapterId: job.chapterId, field: 'title', lang: 'en', engine },
        select: { ms: true },
      }).catch(() => null)
      totalMs = (content.ms || 0) + (titleRowMs?.ms || 0) + (title ? 0 : 0)

      result.title = title || ''
      result.content = content.content
      result.ms = totalMs
      result.chars = plainLen(content.content)
      result.charRate = totalMs > 0 ? Math.round((result.chars / (totalMs / 1000)) * 10) / 10 : 0
      result.cached = content.cached
      result.status = 'completed'
    } catch (e: any) {
      result.status = 'failed'
      result.error = e?.message || String(e)
    } finally {
      // 引擎阶段结束即卸载(腾内存给下一引擎; 对最后一引擎同样生效: hymt 释放 ~2GB)
      await unloadTranslateEngine(engine)
    }
  }
  job.status = 'completed'
  job.finishedAt = new Date().toISOString()
  console.log(`[translate-compare] 对比完成 chapter=${job.chapterId} engines=${job.engines.join(',')} ` +
    job.results.map((r) => `${r.engine}:${r.status}${r.cached ? '(cached)' : ''}${r.ms ? `@${(r.ms / 1000).toFixed(1)}s` : ''}`).join(' '))
}
