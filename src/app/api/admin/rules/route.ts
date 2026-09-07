// 采集规则 CRUD
import { db } from '@/lib/db'
import { ok, fail, readBody } from '@/lib/api'
import { defaultRuleConfig, collectRegexIssues } from '@/lib/crawl/types'
import { withGuard, str, isPlainObject } from '../../_lib/http'

/** 规则配置序列化: 对象→JSON字符串; 字符串→原样; 均限制大小防DB膨胀 */
function configToString(v: unknown): string | null {
  if (isPlainObject(v)) {
    const s = JSON.stringify(v)
    return s.length > 200_000 ? null : s
  }
  if (typeof v === 'string') return v.length > 200_000 ? null : v
  return null
}

/** regex 入口防线(gg-a): 保存前全量审查配置中的正则四入口
 *  (四段 regex 型 expression / 全部 replaceFrom / fetch.tokenPattern regex: 形态 / clean.adPatterns),
 *  非法正则(引擎 try/catch 静默忽略 = 静默失效面)与灾难型嵌套量词(可挂住事件循环)
 *  一律 400 拒绝并指明字段与原因; 零误伤前提已验证(存量 27 规则 251 个正则面字段全数通过) */
function regexGate(v: unknown): string | null {
  const issues = collectRegexIssues(v)
  if (!issues.length) return null
  return `规则配置存在非法/危险正则, 已拒绝保存: ${issues.map((i) => `${i.field} ${i.reason}`).join('; ')}`
}

// 19-A: 列表精简 select — 单条 config 可达 200KB, 100 条规则未精简前响应体可达 20MB。
// 列表展示仅用 id/name/description/enabled/createdAt/updatedAt; 复制/导出等需要完整 config
// 的场景显式带 ?full=1 拉全量(或调用 GET /api/admin/rules/[id])。
const RULE_LIST_SELECT = {
  id: true,
  name: true,
  description: true,
  enabled: true,
  createdAt: true,
  updatedAt: true,
} as const

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    // ?full=1 显式 opt-in 拉取完整规则(含 config), 默认列表精简不含 config
    const full = url.searchParams.get('full') === '1'
    const rules = full
      ? await db.rule.findMany({ orderBy: { updatedAt: 'desc' } })
      : await db.rule.findMany({ orderBy: { updatedAt: 'desc' }, select: RULE_LIST_SELECT })
    return ok(rules)
  })
}

export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody(req)
    const name = str(body?.name, 100).trim()
    if (!name) return fail('规则名称必填')
    let config: string
    if (body?.config === undefined || body?.config === null || body?.config === '') {
      config = JSON.stringify(defaultRuleConfig())
    } else {
      const regexError = regexGate(body.config)
      if (regexError) return fail(regexError, 400)
      const s = configToString(body.config)
      if (s === null) return fail('规则配置过大或类型非法')
      config = s
    }
    const rule = await db.rule.create({
      data: {
        name,
        description: str(body?.description, 500),
        config,
        enabled: body?.enabled !== false,
      },
    })
    return ok(rule)
  })
}
