// ============================================================
// AI 爬虫注册表 — GEO(生成式引擎优化) 配置 (单一事实源, 零依赖)
// ============================================================
// 被 robots.txt 生成路由 + 后台 SitesSection 勾选网格共享:
//   - src/app/api/public/robots/route.ts: 按站点 aiIndex/aiBots 输出
//     每个已放行 AI 爬虫的 User-agent/Allow 段, 未放行的显式 Disallow: /
//   - 后台表单: 12+ 爬虫勾选卡片(公司/用途说明)
//
// token 即 robots.txt 的 User-agent 值(大小写保留官方写法);
// robots 协议对 User-agent 大小写不敏感, 入库统一按本表 canonical 大小写。
// ============================================================

export interface AiBotDef {
  /** robots.txt User-agent 值(canonical 写法, 入库即此值) */
  token: string
  /** 展示名 */
  name: string
  /** 所属公司/产品 */
  company: string
  /** 用途说明 */
  note: string
}

/** 主流 AI 引擎爬虫(训练/搜索/实时浏览) */
export const AI_BOTS: readonly AiBotDef[] = [
  { token: 'GPTBot', name: 'GPTBot', company: 'OpenAI', note: 'ChatGPT 模型训练抓取' },
  { token: 'OAI-SearchBot', name: 'OAI-SearchBot', company: 'OpenAI', note: 'ChatGPT 搜索结果引用' },
  { token: 'ChatGPT-User', name: 'ChatGPT-User', company: 'OpenAI', note: 'ChatGPT 用户实时浏览' },
  { token: 'ClaudeBot', name: 'ClaudeBot', company: 'Anthropic', note: 'Claude 模型训练抓取' },
  { token: 'Claude-User', name: 'Claude-User', company: 'Anthropic', note: 'Claude 用户实时浏览' },
  { token: 'PerplexityBot', name: 'PerplexityBot', company: 'Perplexity', note: 'Perplexity 答案引擎索引' },
  { token: 'Perplexity-User', name: 'Perplexity-User', company: 'Perplexity', note: 'Perplexity 用户实时浏览' },
  { token: 'Google-Extended', name: 'Google-Extended', company: 'Google', note: 'Gemini 训练(不影响 Google 搜索收录)' },
  { token: 'Applebot-Extended', name: 'Applebot-Extended', company: 'Apple', note: 'Apple Intelligence 数据' },
  { token: 'Amazonbot', name: 'Amazonbot', company: 'Amazon', note: 'Alexa/训练数据' },
  { token: 'meta-externalagent', name: 'meta-externalagent', company: 'Meta', note: 'Meta AI 助手' },
  { token: 'CCBot', name: 'CCBot', company: 'Common Crawl', note: '开放语料库(众多模型的上游)' },
  { token: 'Bytespider', name: 'Bytespider', company: '字节跳动', note: '豆包等模型训练' },
  { token: 'cohere-ai', name: 'cohere-ai', company: 'Cohere', note: 'Cohere 模型训练' },
]

export const AI_BOT_TOKENS: readonly string[] = AI_BOTS.map((b) => b.token)

/** 缺省放行清单 = 全部注册爬虫(Site.aiBots 的 DB 默认值, 与 schema.prisma 保持一致) */
export const AI_BOTS_DEFAULT: string = AI_BOT_TOKENS.join(',')

/** token → 定义 */
export function aiBotOf(token: string): AiBotDef | null {
  const t = token.trim().toLowerCase()
  return AI_BOTS.find((b) => b.token.toLowerCase() === t) || null
}

/**
 * 消毒任意来源(JSON/表单)的放行清单:
 * - 逗号/空白分隔, 忽略大小写匹配注册表 → 归一 canonical token
 * - 去重保序; 全部非法/空 → 回退全量默认(宁滥勿缺, 新爬虫默认可进)
 */
export function sanitizeAiBots(raw: unknown): string {
  if (typeof raw !== 'string') return AI_BOTS_DEFAULT
  const seen = new Set<string>()
  for (const part of raw.split(/[,\s;；，]+/)) {
    const def = aiBotOf(part)
    if (def) seen.add(def.token)
  }
  return seen.size ? [...seen].join(',') : AI_BOTS_DEFAULT
}

/** 入库值 → 放行 token 列表; 非法/空回退全量 */
export function aiBotsList(stored: string | null | undefined): string[] {
  if (!stored) return [...AI_BOT_TOKENS]
  const seen = new Set<string>()
  for (const part of stored.split(/[,\s;；，]+/)) {
    const def = aiBotOf(part)
    if (def) seen.add(def.token)
  }
  return seen.size ? [...seen] : [...AI_BOT_TOKENS]
}
