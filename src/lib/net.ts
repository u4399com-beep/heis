// ============================================================
// 网络主机判定 — loopback / 私网 / 元数据 IP 的单一事实源
//
// 整合三处原本各自漂移的实现:
//   - src/lib/crawl/fetcher.ts       `isLoopbackTarget(url)`   代理回环豁免用
//   - mini-services/fetch-relay      `isPrivateIp(h)`          SSRF 防护用
//   - src/app/api/admin/sites/[id]/health/route.ts `isLoopback` 沙箱探活屏蔽用
//
// 两个语义独立的判定:
//   - isLoopbackHost(host) — 纯回环: 用于"代理是否豁免此目标"等"不需拒绝, 只是直连"
//   - isPrivateHost(host)  — 回环 + 私网 + link-local + 元数据 IP:
//                            用于"是否拒绝抓取此 URL"等强 SSRF 防护场景
//
// 主机归一化:
//   - 全小写
//   - 剥 IPv6 方括号 []
//   - 剥端口号(末段 :NN, IPv4 / 主机名上的端口)
//
// 注: 本模块已就位, 但 fetcher.ts / fetch-relay / health/route.ts 因归属其他轮次
// (ah/ai 轮刚动过 / mini-services/*) 不在本轮可改列表, 待后续轮次统一接入.
// ============================================================

/**
 * 主机名归一化: 小写化 + 剥 IPv6 方括号 + 剥端口号.
 * 入参可为:
 *   - "Example.com"
 *   - "127.0.0.1:8080"
 *   - "[::1]:3000"   → "::1"  (方括号内为 IPv6 字面量, 其后 :3000 为端口)
 *   - "::1"          → "::1"  (裸 IPv6, 无端口)
 *   - "localhost:3000"
 * 返回纯 host(无端口、无方括号、小写). 空串返回空.
 */
export function normalizeHost(host: string): string {
  if (!host || typeof host !== 'string') return ''
  const raw = host.toLowerCase().trim()
  // 形如 [IPv6]:port — 剥方括号后取方括号内 IPv6 字面量, 丢弃其后端口
  const bracketed = /^\[(.+)\](?::\d+)?$/.exec(raw)
  if (bracketed) return bracketed[1]
  // 形如 host:port(IPv4 或 主机名, 仅一个 ':')
  // 多于一个 ':' 视为裸 IPv6 字面量(无端口), 原样返回
  if (raw.indexOf(':') !== raw.lastIndexOf(':')) return raw
  const idx = raw.indexOf(':')
  if (idx > 0) return raw.slice(0, idx)
  return raw
}

/**
 * 纯回环判定: localhost / *.localhost / 127.0.0.0/8 / ::1 / 0.0.0.0.
 * 用于"代理是否豁免此目标"(本地 mock/token 代理经外网代理出不去),
 * 与原 fetcher.ts isLoopbackTarget 同口径 — 0.0.0.0 与 127/8 全段都视作回环.
 */
export function isLoopbackHost(host: string): boolean {
  const h = normalizeHost(host)
  if (!h) return false
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h === '::1' || h === '0.0.0.0') return true
  // 127.0.0.0/8 整段(不只 127.0.0.1)
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  return false
}

/**
 * 私网 / 回环 / link-local / 元数据 IP 判定: 强 SSRF 防护场景用.
 * 覆盖:
 *   - 全部回环(委托 isLoopbackHost)
 *   - mDNS / 本地域名后缀 .local / .internal
 *   - 云元数据服务 IP 169.254.169.254(AWS/GCP/Azure 高风险 SSRF 目标)
 *   - IPv4 私网段: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
 *   - IPv4 link-local: 169.254.0.0/16
 *
 * 注: 与原 fetch-relay isPrivateIp 同口径(覆盖 169.254.169.254 + .local/.internal +
 * 10/127/169.254/172.16-31/192.168); 与原 health/route.ts isLoopback 同口径
 * (覆盖 192.168./10./172.16-31. + .local/.internal + 127.0.0.1/0.0.0.0/::1/localhost).
 */
export function isPrivateHost(host: string): boolean {
  const h = normalizeHost(host)
  if (!h) return false
  if (isLoopbackHost(h)) return true
  // mDNS / 本地域名后缀
  if (h.endsWith('.local') || h.endsWith('.internal')) return true
  // 云元数据服务 IP(SSRF 高危)
  if (h === '169.254.169.254') return true
  // IPv4 私网段(纯 IPv4 字面量)
  if (/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.test(h)) {
    const [a, b] = h.split('.').map(Number)
    if (a === 10) return true                  // 10.0.0.0/8
    if (a === 127) return true                 // 127.0.0.0/8 (defensive — isLoopbackHost 已覆盖)
    if (a === 169 && b === 254) return true     // 169.254.0.0/16 link-local
    if (a === 172 && b >= 16 && b <= 31) return true  // 172.16.0.0/12
    if (a === 192 && b === 168) return true    // 192.168.0.0/16
  }
  return false
}
