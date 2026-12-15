// 前台书籍详情 + 目录(TDK/SEO数据源) + ?lang= 语种本地化
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { isCoverUsable } from '@/lib/crawl/cover-guard'
import { withGuard, str, clampInt, validateCuid } from '../../_lib/http'
import { parsePublicLang, localizeBookList, localizeChapterTitles } from '@/lib/translate'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const id = str(url.searchParams.get('id'), 64).trim()
    // 53-B: tocPage 上限 1_000_000 → 10_000(size 300 × 10K = 300 万 skip 上限远超表行数;
    // 本路由为公开无鉴权面, 巨大 page 仅制造 SQLite OFFSET O(n) 全表扫描 DoS —
    // 与 ap 轮 /api/public/books 列表路由同口径收口。真实万章书页深翻页 10K 已远超需求,
    // 越界 page 由前台 tocTotalPages 边界拦在前端, 这里做后端兜底)
    const tocPage = clampInt(url.searchParams.get('tocPage'), 1, 1, 10_000)
    const tocSize = clampInt(url.searchParams.get('tocSize'), 100, 1, 300)
    if (!id) return fail('缺少id')
    // 早退拒绝非 cuid 格式, 避免对随机串探测流量做 DB findUnique
    if (!validateCuid(id)) return fail('invalid id', 400)

    const book = await db.book.findUnique({
      where: { id },
      include: { category: true },
    })
    if (!book) return fail('书籍不存在', 404)

    // 最新章節: 真正的尾部章节 (idx desc, 取 16 条) — 详情页侧栏直接消费,
      // 不再依赖 tocPage=1 的前 100 条推导 (旧实现侧栏显示的是 idx~87-100, 非真实最新)
      // realWordCount: 章节正文实际字数聚合 — book.wordCount 可能为 0(未同步) 或过期,
      //   以聚合值为准(更准确), 前台字数统计直接消费
      const [total, tags, chapters, latestChapters, wcAgg] = await Promise.all([
        db.chapter.count({ where: { bookId: id } }),
        db.bookTag.findMany({ where: { bookId: id }, orderBy: { hits: 'desc' }, take: 30 }),
        db.chapter.findMany({
          where: { bookId: id },
          orderBy: { idx: 'asc' },
          select: { id: true, idx: true, title: true, wordCount: true, volume: true },
          skip: (tocPage - 1) * tocSize,
          take: tocSize,
        }),
        db.chapter.findMany({
          where: { bookId: id },
          orderBy: { idx: 'desc' },
          select: { id: true, idx: true, title: true, wordCount: true, volume: true },
          take: 16,
        }),
        db.chapter.aggregate({ where: { bookId: id }, _sum: { wordCount: true } }),
      ])
    const realWordCount = wcAgg._sum.wordCount || 0

    // cover 文件失效(缺失/占位图) → 归一化为空: 详情页在图文区之外, 书仍展示,
    // 但封面区回退渐变占位而非渲染"暂无封面"样图/碎图
    const coverUsable = await isCoverUsable(book.cover)

    // 语种本地化: 书籍元信息(书名/简介: en 查 Translation 择优) + 目录章题
    const lang = parsePublicLang(new URL(req.url).searchParams.get('lang'))
    const meta = { id: book.id, name: book.name, author: book.author, intro: book.intro, keywords: book.keywords, latestChapter: book.latestChapter }
    const [loc] = lang === 'zh-CN' ? [meta] : await localizeBookList([meta], lang)
    const [locChapters, locLatest] = lang === 'zh-CN'
      ? [chapters, latestChapters]
      : [await localizeChapterTitles(chapters, lang, book.id), await localizeChapterTitles(latestChapters, lang, book.id)]

    return ok({
      book: {
        id: book.id,
        name: loc.name,
        author: loc.author || book.author,
        intro: loc.intro,
        cover: coverUsable ? book.cover : '',
        status: book.status,
        keywords: loc.keywords || book.keywords,
        // 字数以章节聚合为准 (book.wordCount 可能为 0 或过期)
        wordCount: Math.max(book.wordCount, realWordCount),
        latestChapter: loc.latestChapter || book.latestChapter,
        // 安全面(rr-d): sourceUrl 是采集源地址, 仅管理端需要(重采/来源展示), 前台零消费 —
        // 列表/搜索/关键词路由本就不含该字段, 详情路由原先独漏 → 公开面剥离, 防采集源站暴露
        category: book.category?.name || '未分类',
        categoryId: book.categoryId,
        updatedAt: book.updatedAt,
      },
      tocTotal: total,
      tocPage,
      tocSize,
      tocTotalPages: Math.ceil(total / tocSize) || 1,
      chapters: locChapters,
      latestChapters: locLatest,
      tags,
    })
  })
}
