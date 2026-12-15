// 前台书籍列表 — 支持站群偏移量/分类/搜索/分页 + ?lang= 语种本地化
import { db } from '@/lib/db'
import { ok } from '@/lib/api'
import { filterUsableCovers } from '@/lib/crawl/cover-guard'
import { withGuard, str, likeSafe, clampInt, validateCuid } from '../../_lib/http'
import { parsePublicLang, localizeBookList } from '@/lib/translate'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const siteId = str(url.searchParams.get('site'), 64).trim()
    const q = likeSafe(url.searchParams.get('q'))
    const cat = str(url.searchParams.get('cat'), 64).trim()
    const status = str(url.searchParams.get('status'), 20).trim()
    const sort = str(url.searchParams.get('sort'), 20).trim() || 'latest'
    // 分页边界: page≥1 / size 1~60, 防 skip/take 负数导致 Prisma 500
    // 51-B: page 上限 1_000_000 → 10_000(size 60 × 10K = 60 万 skip 上限, SQLite OFFSET
    // O(n) 扫描, 巨大 page 仅制造全表扫描 DoS 面; 真实万册站点无需深翻页, 用搜索/分类代替)
    const page = clampInt(url.searchParams.get('page'), 1, 1, 10_000)
    const size = clampInt(url.searchParams.get('size'), 24, 1, 60)
    const lang = parsePublicLang(url.searchParams.get('lang'))

    // cuid 早退: 防任意字符串进 DB findUnique (探测/DoS 面); cat 非 cuid 直接走"无分类筛选"
    if (siteId && !validateCuid(siteId)) return ok({ total: 0, page, size, books: [] })

    // 站群: 偏移量 + 可选域名 (站点不存在时 offset 保持 0)
    let offset = 0
    if (siteId) {
      const site = await db.site.findUnique({ where: { id: siteId } })
      if (site) offset = Math.max(0, site.offset)
    }

    const where: Record<string, unknown> = {}
    // 无封面书一律不进图文区(用户需求): 采集端已 skip 无封面书(runner.ts), 此处兜底
    // 过滤存量/下载失败窗口期的空 cover 书(cover String @default(""), 永不为 null)
    where.cover = { not: '' }
    if (q) where.OR = [{ name: { contains: q } }, { author: { contains: q } }, { keywords: { contains: q } }]
    // cat 仅在通过 cuid 校验时作为分类筛选, 否则忽略(避免脏值命中空集)
    if (cat && validateCuid(cat)) where.categoryId = cat
    // 状态白名单: 非法值忽略(不报错), 防任意字符串进查询
    if (status && ['unknown', 'ongoing', 'completed'].includes(status)) where.status = status

    // 排序白名单(防 orderBy 注入任意字段)
    const orderBy = sort === 'words' ? { wordCount: 'desc' as const } : { updatedAt: 'desc' as const }

    const [total, books] = await Promise.all([
      db.book.count({ where }),
      db.book.findMany({
        where,
        orderBy,
        skip: offset + (page - 1) * size,
        take: size,
        include: { category: true },
      }),
    ])

    // 文件级兜底(用户需求: cover 文件存在性校验): cover 非空但本地文件缺失/为
    // "暂无封面"占位图的书同样不进图文区。外链封面本地无法校验 → 放行(前端
    // <img> onError 回退渐变占位)。total 为 DB 计数, 与实际展示数可能有少量偏差
    const usableBooks = await filterUsableCovers(books)
    // 语种本地化: zh-TW 即时 OpenCC / en 查 Translation(缺译保留中文)
    const localized = lang === 'zh-CN' ? usableBooks : await localizeBookList(usableBooks, lang)

    return ok({
      total: Math.max(0, total - offset),
      page,
      size,
      books: localized.map((b) => ({
        id: b.id,
        name: b.name,
        author: b.author,
        intro: (b.intro || '').slice(0, 120),
        cover: b.cover,
        status: b.status,
        wordCount: b.wordCount,
        latestChapter: b.latestChapter,
        category: b.category?.name || '未分类',
        categoryId: b.categoryId,
        updatedAt: b.updatedAt,
      })),
    })
  })
}
