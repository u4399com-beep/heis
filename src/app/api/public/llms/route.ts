// ============================================================
// llms.txt 生成 (GEO: 生成式引擎优化标准内容入口, https://llmstxt.org)
// - rewrite: /llms.txt → 本路由(next.config)
// - AI 助手(ChatGPT/Perplexity/Claude)读取站点概览的 Markdown 入口:
//   H1 站点名 + 概述引用块 + 热门书籍(伪静态 URL)+ 分类导航 + 站点链接
// - 站点解析: ?site= → host 域名匹配 → 默认站(与 page.tsx 同链)
// - 10 分钟公共缓存(热数据 updatedAt 排序, 无需更实时)
// ============================================================
import { db } from '@/lib/db'
import { buildBookUrl, buildCategoryUrl } from '@/lib/pseudostatic'
import { withGuard } from '../../_lib/http'

/** 站点域名 → 安全 https origin(非法/空返回 null) */
function safeOrigin(domain: string): string | null {
  const d = domain.trim().toLowerCase()
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/.test(d)) return null
  return `https://${d}`
}

/** 字数格式化(llms 展示用, 与前台同规则的服务端独立实现) */
function fmtWords(n?: number | null): string {
  if (!n || n <= 0) return ''
  if (n >= 100000000) return (n / 100000000).toFixed(2).replace(/\.?0+$/, '') + ' 亿字'
  if (n >= 10000) {
    const w = n / 10000
    return (w >= 100 ? Math.round(w) : Number(w.toFixed(1))) + ' 万字'
  }
  return n + ' 字'
}

const HOT_BOOK_LIMIT = 30

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const siteId = (url.searchParams.get('site') || '').trim()

    // 站点解析: ?site=(cuid 短路) → host 匹配 → 默认站
    let site: {
      id: string; name: string; domain: string; title: string; description: string
      keywords: string; pseudoStatic: string
    } | null = null
    try {
      if (siteId && /^[a-z0-9]{20,40}$/i.test(siteId)) {
        const explicit = await db.site.findUnique({ where: { id: siteId } })
        if (explicit && explicit.status) site = explicit
      }
      if (!site) {
        const host = req.headers.get('host') || ''
        if (host) {
          const byHost = await db.site.findFirst({ where: { domain: host, status: true } })
          if (byHost) site = byHost
        }
      }
      if (!site) {
        const def = await db.site.findFirst({ where: { isDefault: true, status: true } })
        if (def) site = def
      }
      // 第 4 级回退(与 page.tsx resolveSite 同口径): 无默认站时取任意启用站
      if (!site) {
        const any = await db.site.findFirst({ where: { status: true } })
        if (any) site = any
      }
    } catch {
      /* DB 不可用 → 输出最小可用文件 */
    }

    if (!site) {
      return new Response('# 小说站\n\n> 暂无可用站点\n', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }

    const origin = safeOrigin(site.domain) || url.origin
    const siteTitle = site.title || site.name
    const style = site.pseudoStatic || 'query'

    const lines: string[] = []
    lines.push(`# ${siteTitle}`)
    lines.push('')
    lines.push(`> ${site.description || `${site.name}提供各类小说免费在线阅读。`}`)
    lines.push('')
    lines.push(
      `${site.name}是一个免费小说在线阅读网站，收录各分类小说，支持网页阅读与 TXT 整本下载。` +
        `本文件遵循 llms.txt 规范，供 AI 助手理解与引用本站内容。` +
        (site.keywords ? `内容标签：${site.keywords.split(/[,，、;；\s]+/).slice(0, 12).join('、')}。` : ''),
    )
    lines.push('')

    // 热门书籍(按 updatedAt 倒序, 每本一行: 链接 + 作者/字数/状态事实)
    let books: { id: string; name: string; author: string; wordCount: number; status: string }[] = []
    let total = 0
    try {
      ;[books, total] = await Promise.all([
        db.book.findMany({
          orderBy: { updatedAt: 'desc' },
          take: HOT_BOOK_LIMIT,
          select: { id: true, name: true, author: true, wordCount: true, status: true },
        }),
        db.book.count(),
      ])
    } catch {
      /* 书库查询失败 → 只输出站点概述 */
    }

    if (books.length) {
      lines.push('## 热门小说')
      lines.push('')
      for (const b of books) {
        const words = fmtWords(b.wordCount)
        const status = b.status === 'completed' ? '已完结' : b.status === 'ongoing' ? '连载中' : ''
        const facts = [b.author ? `${b.author} 著` : '', words, status].filter(Boolean).join('，')
        lines.push(`- [${b.name}](${origin}${buildBookUrl(b.id, style)})${facts ? `: ${facts}` : ''}`)
      }
      lines.push('')
    }

    // 分类导航
    try {
      const cats = await db.category.findMany({
        orderBy: { sortOrder: 'asc' },
        take: 24,
        select: { name: true },
      })
      if (cats.length) {
        lines.push('## 分类')
        lines.push('')
        for (const c of cats) {
          lines.push(`- [${c.name}小说](${origin}${buildCategoryUrl(c.name, style)}): ${c.name}分类小说列表`)
        }
        lines.push('')
      }
    } catch {
      /* 分类查询失败 → 跳过 */
    }

    lines.push('## 站点信息')
    lines.push('')
    lines.push(`- [首页](${origin}/?view=home): ${siteTitle}首页${total ? `，共收录 ${total} 部小说` : ''}`)
    lines.push(`- [站内搜索](${origin}/?view=search): 按书名/作者/关键词检索小说`)
    lines.push(`- [sitemap.xml](${origin}/sitemap.xml): 全部书籍与章节地址索引`)
    lines.push(`- [robots.txt](${origin}/robots.txt): 爬虫规则（含 AI 引擎放行配置）`)

    return new Response(lines.join('\n') + '\n', {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=600',
      },
    })
  })
}
