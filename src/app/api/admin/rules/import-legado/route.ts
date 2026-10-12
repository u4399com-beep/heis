// ============================================================
// Legado 书源导入路由 — 从 yckceo URL 或 raw JSON 导入
// POST /api/admin/rules/import-legado
//   body: { url?: string, json?: string }
//   url: yckceo 书源 URL (如 https://www.yckceo.com/yuedu/shuyuans/json/id/1298.json)
//   json: legado 书源 JSON 字符串 (直接粘贴)
// 响应: { ok: true, data: { imported: N, skipped: M, errors: [...] } }
// ============================================================
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, str } from '../../../_lib/http'
import { convertLegadoArray, type LegadoBookSource } from '@/lib/legado-converter'
import { db } from '@/lib/db'
import { collectRegexIssues } from '@/lib/crawl/types'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const MAX_IMPORT = 200 // 单次最多导入 200 条

export const runtime = 'nodejs'

/** 用 curl 抓取 URL (比 fetch 更能应对 TLS 重置/连接不稳定, 带 5 次重试) */
async function fetchWithCurl(url: string, timeoutMs: number): Promise<string> {
  const { stdout } = await execFileAsync('curl', [
    '-sL',
    '--connect-timeout', '15',
    '--max-time', String(Math.ceil(timeoutMs / 1000)),
    '--retry', '5',
    '--retry-delay', '3',
    '--retry-all-errors', // 重试所有错误(含 TLS 重置), curl 7.71+
    '-H', 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
    '-H', 'Accept: application/json, text/plain, */*',
    url,
  ], { maxBuffer: 20 * 1024 * 1024, timeout: timeoutMs + 30_000 }) // 20MB max, 进程超时比 curl 自身多 30s
  return stdout
}

async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody(req)
    const url = str(body?.url, 2000).trim()
    const jsonStr = str(body?.json, 10_000_000).trim()

    if (!url && !jsonStr) {
      return fail('请提供 url 或 json 参数')
    }

    let rawJson: string = ''

    if (url) {
      // 从 URL 抓取 legado 书源 JSON
      // yckceo 常见 TLS 连接重置, curl --retry 比 fetch 更稳定
      try {
        rawJson = await fetchWithCurl(url, 60_000)
        if (!rawJson || rawJson.trim().length === 0) {
          return fail('抓取书源 URL 失败: 返回空内容', 502)
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        // curl 失败时尝试 fetch 兜底
        try {
          const res = await fetch(url, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
              'Accept': 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(60_000),
            redirect: 'follow',
          })
          if (!res.ok) {
            return fail(`抓取书源 URL 失败: curl(${msg.slice(0, 80)}) + fetch(HTTP ${res.status}) 均失败。可手动下载 JSON 后粘贴导入。`, 502)
          }
          rawJson = await res.text()
        } catch (e2: unknown) {
          const msg2 = e2 instanceof Error ? e2.message : String(e2)
          return fail(`抓取书源 URL 失败: curl(${msg.slice(0, 80)}) + fetch(${msg2.slice(0, 80)}) 均失败。可手动下载 JSON 后粘贴导入。`, 502)
        }
      }
    } else {
      rawJson = jsonStr
    }

    // 解析 JSON
    let sources: LegadoBookSource[]
    try {
      const parsed = JSON.parse(rawJson)
      if (Array.isArray(parsed)) {
        sources = parsed as LegadoBookSource[]
      } else if (parsed && typeof parsed === 'object') {
        sources = [parsed as LegadoBookSource]
      } else {
        return fail('书源 JSON 格式错误: 不是数组或对象')
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      return fail(`JSON 解析失败: ${msg}`)
    }

    if (sources.length === 0) {
      return fail('书源数组为空')
    }

    // 限制单次导入数量
    const toImport = sources.slice(0, MAX_IMPORT)

    // 转换 legado → heis
    const heisRules = convertLegadoArray(toImport)

    if (heisRules.length === 0) {
      return fail('转换后无有效规则 (可能全部为 JS/API 站点无法自动转换)')
    }

    // 逐条入库 (幂等: 同名先删后建)
    let imported = 0
    let skipped = 0
    const errors: string[] = []

    for (const rule of heisRules) {
      try {
        // regex 安全检查
        const issues = collectRegexIssues(rule.config)
        if (issues.length > 0) {
          skipped++
          errors.push(`[${rule.name}] 正则不安全: ${issues[0].field} ${issues[0].reason}`)
          continue
        }

        // 幂等: 同名先删
        const existing = await db.rule.findFirst({ where: { name: rule.name }, select: { id: true } })
        if (existing) {
          await db.rule.delete({ where: { id: existing.id } })
        }

        // 入库
        await db.rule.create({
          data: {
            name: rule.name.slice(0, 100),
            description: rule.description.slice(0, 2000),
            enabled: rule.enabled,
            config: JSON.stringify(rule.config),
          },
        })
        imported++
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        skipped++
        errors.push(`[${rule.name}] ${msg.slice(0, 100)}`)
      }
    }

    return ok({ imported, skipped, total: toImport.length, errors: errors.slice(0, 20) })
  })
}

export { POST }
