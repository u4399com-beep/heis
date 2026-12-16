// ============================================================
// robots.txt 生成 (GEO: 按站点 AI 收录配置输出 AI 爬虫规则)
// - rewrite: /robots.txt → 本路由(next.config), 已删除 public/robots.txt 静态文件
//   (afterFiles rewrite 不会覆盖静态文件, 两者只能留一个)
// - 站点解析: ?site= → host 域名匹配 → 默认站(与 page.tsx 同链)
// - 输出: 通用规则(禁 /api/admin/) + 每个放行 AI 爬虫 User-agent/Allow 段 +
//   未放行 AI 爬虫显式 Disallow: / + Sitemap + llms.txt 入口提示
// - AI 爬虫清单见 src/lib/ai-bots.ts(GPTBot/ClaudeBot/PerplexityBot 等 14 个)
// ============================================================
import { db } from '@/lib/db'
import { AI_BOTS, aiBotsList } from '@/lib/ai-bots'
import { withGuard } from '../../_lib/http'

/** 站点域名 → 安全 https origin(非法/空返回 null, 跳过该行) */
function safeOrigin(domain: string): string | null {
  const d = domain.trim().toLowerCase()
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/.test(d)) return null
  return `https://${d}`
}

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const siteId = (url.searchParams.get('site') || '').trim()

    // 站点解析: ?site=(cuid 短路防探测) → host 匹配 → 默认站
    let site: { id: string; name: string; domain: string; aiIndex: boolean; aiBots: string } | null = null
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
      // 第 4 级回退(与 page.tsx resolveSite 同口径): 无默认站时取任意启用站,
      // 保证沙箱/未设默认站场景 robots.txt 仍输出站点级 GEO 配置
      if (!site) {
        const any = await db.site.findFirst({ where: { status: true } })
        if (any) site = any
      }
    } catch {
      /* DB 不可用 → 输出通用规则兜底 */
    }

    // Sitemap 地址: 优先站点域名 origin, 否则当前请求 origin
    const origin = safeOrigin(site?.domain || '') || url.origin

    const lines: string[] = []
    lines.push(`# robots.txt${site ? ` — ${site.name}` : ''}`)
    lines.push('')
    lines.push('User-agent: *')
    lines.push('Allow: /')
    lines.push('Disallow: /api/admin/')
    lines.push('')

    // GEO: AI 引擎爬虫规则 — aiIndex=false 全拒; 否则按 aiBots 放行清单逐个输出
    const allowed = site && site.aiIndex !== false ? new Set(aiBotsList(site.aiBots)) : new Set<string>()
    lines.push('# --- AI 引擎爬虫 (GEO 配置, 站点编辑 → AI 收录) ---')
    for (const bot of AI_BOTS) {
      lines.push('')
      lines.push(`# ${bot.name} — ${bot.company}: ${bot.note}`)
      lines.push(`User-agent: ${bot.token}`)
      lines.push(allowed.has(bot.token) ? 'Allow: /' : 'Disallow: /')
    }

    lines.push('')
    lines.push(`Sitemap: ${origin}/sitemap.xml`)
    // llms.txt: 生成式引擎(LLM)内容入口(https://llmstxt.org), AI 助手可直接读取站点概览
    lines.push(`# AI 助手内容入口: ${origin}/llms.txt`)

    return new Response(lines.join('\n') + '\n', {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=600',
      },
    })
  })
}
