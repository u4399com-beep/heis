// 站点健康检查 (Task 23-A 新功能)
// ============================================================
// GET /api/admin/sites/[id]/health → 无状态 HEAD 探测站点域名可达性
// 返回信封: { ok: true, data: { reachable, statusCode, responseTimeMs, probedAt } }
//
// 实现要点:
//   - HEAD 请求 site.domain 5s 超时 (AbortController), 超时算 unreachable
//   - localhost 域名直接判 reachable: false (沙箱内本地服务不可由本路由外部探活)
//   - 仅做单次即时探测, 不存储历史 (按需查询, 与 21-A 新功能机会中 cron 模式边界划分)
//   - statusCode: 0 表示网络层失败 (DNS/TCP/超时); HTTP 状态码原样透传 (含 4xx/5xx 也算 reachable)
//   - responseTimeMs: 从 fetch 开始到 headers 收到为止的墙钟毫秒数
// ============================================================
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { withGuard } from '../../../../_lib/http'

const CUID_RE = /^[a-z0-9]{20,30}$/i
const HEALTH_TIMEOUT_MS = 5000
/** localhost / 127.0.0.1 / 内网保留段不探活 (本路由运行在服务端, 探不到沙箱外部地址) */
function isLoopback(domain: string): boolean {
  const host = domain.split(':')[0] // 剥离端口
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('192.168.') ||
    host.startsWith('10.') ||
    host.startsWith('172.16.') ||
    host.startsWith('172.17.') ||
    host.startsWith('172.18.') ||
    host.startsWith('172.19.') ||
    host.startsWith('172.20.') ||
    host.startsWith('172.21.') ||
    host.startsWith('172.22.') ||
    host.startsWith('172.23.') ||
    host.startsWith('172.24.') ||
    host.startsWith('172.25.') ||
    host.startsWith('172.26.') ||
    host.startsWith('172.27.') ||
    host.startsWith('172.28.') ||
    host.startsWith('172.29.') ||
    host.startsWith('172.30.') ||
    host.startsWith('172.31.') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  )
}

interface HealthData {
  reachable: boolean
  statusCode: number
  responseTimeMs: number
  probedAt: string
  /** 网络层失败时的简短错误信息(供客户端 toast 区分超时/DNS/拒绝) */
  error?: string
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withGuard(async () => {
    const { id } = await params
    if (!CUID_RE.test(id)) return fail('无效的站点 ID', 400)
    const site = await db.site.findUnique({ where: { id } })
    if (!site) return fail('站点不存在', 404)

    const domain = (site.domain || '').trim().toLowerCase()
    if (!domain) return ok<HealthData>({ reachable: false, statusCode: 0, responseTimeMs: 0, probedAt: new Date().toISOString() })

    // localhost / 内网保留段直接判定不可达 (本路由无法探活到沙箱内部地址)
    if (isLoopback(domain)) {
      return ok<HealthData>({ reachable: false, statusCode: 0, responseTimeMs: 0, probedAt: new Date().toISOString() })
    }

    const url = `https://${domain}/`
    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS)
    try {
      // HEAD 请求最小化传输; redirect: 'follow' 跟随常见 CDN 跳转
      const res = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        signal: controller.signal,
        // 不发送 cookie/认证信息; 仅做可达性探测
        headers: { 'User-Agent': 'heis-health-check/1.0' },
      })
      const responseTimeMs = Date.now() - startedAt
      return ok<HealthData>({
        reachable: true,
        statusCode: res.status,
        responseTimeMs,
        probedAt: new Date().toISOString(),
      })
    } catch (e: unknown) {
      const responseTimeMs = Date.now() - startedAt
      // 超时 / DNS 失败 / TCP 拒绝 → reachable: false, 不区分原因 (statusCode: 0)
      // 保留 error message 用于客户端 toast 显示
      const message = e instanceof Error ? e.message : String(e)
      return ok<HealthData>({
        reachable: false,
        statusCode: 0,
        responseTimeMs,
        probedAt: new Date().toISOString(),
        error: message.slice(0, 200),
      })
    } finally {
      clearTimeout(timer)
    }
  })
}
