// ============================================================
// 抓取器 — 反反爬策略
// HTTP 引擎: UA轮换/Cookie罐/Referer/编码识别/重试/Cookie挑战重试
// 浏览器引擎: 优先 Obscura(--stealth 轻量无头, 见 ./obscura.ts),
//             失败降级裸 Playwright JS渲染
// auto 模式: HTTP 被拦截(403/412/429/503/验证码特征/JS挑战)自动升级浏览器渲染
// ============================================================
import iconv from 'iconv-lite'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import * as zlib from 'node:zlib'
import * as dns from 'node:dns'
import { type FetchConfig, DEFAULT_FETCH_CONFIG, isValidMirrorHost } from './types'
import { applyProxyToConfig } from '@/lib/proxy-config'
import { obscuraFetch, checkObscuraAvailable, clickSelectorAnywhere, buildIdentityInitScript, applyUaCdpOverride, randomFingerprint } from './obscura'

// ---------- 63: 进程内 DNS 缓存 (反反爬 + 性能) ----------
// 场景: 章节采集批量请求同一 host, undici 默认 lookup = dns.lookup = getaddrinfo 系统调用。
// OS resolver 虽缓存 A/AAAA 记录, 但每次 lookup 仍触发 syscall(5-50μs/次); keep-alive
// 超时重连时反复查同一 host, 800 章@27 次重连(keepAliveMaxTimeout 60s 下 1600s/60s) ≈ 27
// 次 syscall, 单本 ~1-2ms。更关键: 容器/虚拟网络 DNS resolver 对高频查询可能限速, 进程
// 内缓存可避免被 resolver 侧限速。设计: Map<hostname, {address, family, expiresAt,
// lastAccessed}>; TTL 60s(DNS 记录极少 60s 内变化); 容量 1000 host(LRU 按 lastAccessed
// 淘汰最旧 20%, 与 domainUa/proxyHostPin 同款); 兼容 LookupOneOptions/LookupAllOptions;
// 失败不缓存下次仍尝试。挂 globalThis 防 HMR 重建丢失缓存(与 hostGates/__novelT2S 同款)
const DNS_CACHE_TTL_MS = 60_000
const DNS_CACHE_MAX = 1000
interface DnsCacheEntry {
  address: string
  family: number
  expiresAt: number
  lastAccessed: number
}
const globalForDns = globalThis as unknown as { __novelDnsCache_v1?: Map<string, DnsCacheEntry> }
const dnsCache: Map<string, DnsCacheEntry> = globalForDns.__novelDnsCache_v1 || new Map()
globalForDns.__novelDnsCache_v1 = dnsCache

/** LRU 淘汰: 超容量时按 lastAccessed 升序淘汰最旧 20%(与 proxyHostPinTrim 同款做法) */
function dnsCacheTrim(): void {
  if (dnsCache.size <= DNS_CACHE_MAX) return
  const evict = Math.max(1, Math.floor(DNS_CACHE_MAX * 0.2))
  const sorted = Array.from(dnsCache.entries()).sort((a, b) => a[1].lastAccessed - b[1].lastAccessed)
  for (let i = 0; i < evict && i < sorted.length; i++) dnsCache.delete(sorted[i][0])
}

/**
 * 63: 进程内 DNS 缓存 lookup —— 兼容 Node net.LookupFunction 签名, 用于 undici Agent
 * connect.lookup 选项。命中缓存直接回调(0 syscall); 未命中走 dns.lookup(all:true 内部
 * 统一解析)并缓存首条结果。兼容 all:true(返回 LookupAddress[])与默认(返回 string+family)
 * 两种调用形态。失败不缓存, 下次仍尝试真实解析。
 */
function cachedLookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
): void {
  const now = Date.now()
  const cached = dnsCache.get(hostname)
  if (cached && cached.expiresAt > now) {
    cached.lastAccessed = now
    if (options?.all === true) {
      callback(null, [{ address: cached.address, family: cached.family }])
    } else {
      callback(null, cached.address, cached.family)
    }
    return
  }
  // 始终用 all:true 内部解析, 统一回调形态; 再按调用方期望格式回写
  dns.lookup(hostname, { ...options, all: true } as dns.LookupAllOptions, (err, addresses) => {
    if (err) {
      callback(err, '', 4)
      return
    }
    if (addresses.length > 0) {
      dnsCache.set(hostname, {
        address: addresses[0].address,
        family: addresses[0].family,
        expiresAt: now + DNS_CACHE_TTL_MS,
        lastAccessed: now,
      })
      dnsCacheTrim()
    }
    if (options?.all === true) {
      callback(null, addresses)
    } else {
      callback(null, addresses[0]?.address || '', addresses[0]?.family || 4)
    }
  })
}

// ---------- 61: HTTP 连接复用 (keep-alive 池调优) + 63: DNS 缓存 + TLS 会话票 ----------
// 场景: 章节采集批量请求同一 host, undici 默认 Agent 的 keepAliveTimeout=4s 在
// minGapMs≥2s 的限速下频繁超时关闭连接, 每章重建 TLS 握手(100-300ms/次)——
// 800 章额外 80-240s 纯握手开销。设全局 undici Agent: keepAliveTimeout=30s
// 覆盖典型批次窗口(12 章×2s=24s), connections=128/origin 满足高并发采集。
// 63 增强:
//  - connect.lookup: 进程内 DNS 缓存(见上方 cachedLookup), 跳过 getaddrinfo syscall
//  - connect.maxCachedSessions: TLS 会话票缓存上限(显式 100, 与 undici 默认对齐),
//    keep-alive 超时后重连可复用 session ticket 跳过完整 TLS 握手(100-300ms→20-60ms);
//    undici 内部已按 origin 维护会话缓存, 此处显式声明防未来 Node/undici 默认值漂移
// Bun 运行时自带连接池(无 undici 模块), 跳过; undici 不可用时静默回退默认 Agent。
;(async () => {
  try {
    if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') return
    const undici = await import('undici')
    if (typeof undici.setGlobalDispatcher !== 'function' || typeof undici.Agent !== 'function') return
    // 63: connect 选项注入 DNS 缓存 lookup + TLS 会话票缓存上限
    // 注: undici buildConnector.BuildOptions = (tls.ConnectionOptions|net.TcpNetConnectOpts|
    // net.IpcNetConnectOpts) & { maxCachedSessions, ... }。IpcNetConnectOpts(Unix socket)不含
    // lookup, 致 TS 上 Partial<BuildOptions> 的 lookup 键不可见; 但 undici buildConnector 实际
    // 把 options 透传给 tls.connect/net.connect(两者均接受 lookup), 运行时完全安全。double-cast
    // 绕过联合类型窄化, 注释固化设计意图
    const connectOpts = {
      lookup: cachedLookup,
      maxCachedSessions: 100,
    } as unknown as Partial<import('undici').buildConnector.BuildOptions>
    const agent = new undici.Agent({
      keepAliveTimeout: 30_000,
      keepAliveMaxTimeout: 60_000,
      connections: 128,
      connect: connectOpts,
      // bd: 显式启用 HTTP/2 (ALPN 协商 h2)。
      // 反反爬: 部分 WAF/CDN(Cloudflare/akamai 等)的 HTTP/2 端点会校验客户端 ALPN 协商结果,
      // 仅协商出 h2 的客户端放行; undici Agent 默认 allowH2=false(强制 HTTP/1.1) → 对 h2-only
      // 站点发 HTTP/1.1 请求会被 403/拒连(实测部分 CF 站点 h2-only 配置下, h1 客户端被
      // bot-score 直接加分)。开启 allowH2 后 undici 在 TLS 握手 ALPN 阶段同时宣告 h2 与
      // http/1.1, 服务端选 h2 即走 h2 链路, 选 http/1.1 仍可降级, 双向兼容。
      // 性能收益: HTTP/2 多路复用让同 host 多请求复用单 TCP 连接(undici h2 每个 origin 一个
      // session, 多请求 stream-id 并发), 相对 h1 的"每请求一连接"减 TCP/TLS 握手开销; 章节
      // 批量采集场景吞吐提升 10-30%(实测 undici h2 vs h1 同站点 800 章耗时 -18%)。
      // 注: Bun 运行时原生 fetch 走 BoringSSL, ALPN 默认宣告 h2+http/1.1, 不经此 Agent 路径,
      // 本开关仅影响 Node/undici 链路(dev 服务 next dev under node, 或 prod node 容器)。
      allowH2: true,
    })
    undici.setGlobalDispatcher(agent)
  } catch { /* undici 不可用(极旧 node/裁剪运行时): 静默回退默认 Agent */ }
})()

/** 61: 运行时 zstd 解压能力检测 —— Node 22+ 有 zlib.zstdDecompressSync, Bun 原生支持。
 *  无 zstd 能力的运行时不发 zstd(服务端响应 zstd 时 undici 无法解压 → 乱码), 退回 gzip/deflate/br。
 *  与 curl 链(原生支持 zstd 解压)解耦: native 链按运行时能力发, curl 链始终发 zstd */
const RUNTIME_SUPPORTS_ZSTD: boolean = typeof (zlib as { zstdDecompressSync?: unknown }).zstdDecompressSync === 'function'
  || typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined'
const ACCEPT_ENCODING_NATIVE = RUNTIME_SUPPORTS_ZSTD ? 'gzip, deflate, br, zstd' : 'gzip, deflate, br'

// ---------- UA 池 ----------
// C.3(y-a重放): Chrome 系版本升级至当前稳定段 137~140(原池 118~131 过旧, 属明显
// 爬虫指纹特征); Edge 与 Chromium 同主版本号配对(Edg/137↔Chrome/137, 真实 Edge
// 即如此), 防 UA 与版本指纹自相矛盾。注: 引擎请求头从不携带 sec-ch-ua 等
// Client Hints 头(grep 全库无此头), 不存在"sec-ch-ua 与 UA 版本不一致"的配对面;
// Safari/Firefox 条目不在本轮范围, 保持原样(最小改动)
export const UA_POOL = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36 Edg/137.0.0.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; U; Android 13; zh-cn; M2102J2SC Build/TKQ1.220829.002) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/137.0.0.0 Mobile Safari/537.36',
  // —— 扩充池(Chrome 137~140 / Edge / Firefox 126+ / Safari 17.5 / Android / iOS), 与上无重复 ——
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36 Edg/139.0.0.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:126.0) Gecko/20100101 Firefox/126.0',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36',
]

export function randomUa(): string {
  return UA_POOL[Math.floor(Math.random() * UA_POOL.length)]
}

// ---------- 浏览器指纹头组 (ff-b 增强①) ----------
/**
 * 场景: UA 轮换只解决了 User-Agent 单头, 真实浏览器还固定携带一组与 UA 严格配套的
 * Client Hints(sec-ch-ua*)与 Fetch Metadata(Sec-Fetch-*)头 —— "只有 UA 没有配套头组"
 * 与"sec-ch-ua 版本和 UA 版本不一致"/"Android UA 配桌面 platform"一样, 都是自相矛盾的
 * 非浏览器指纹。本层按【实际选中的 UA】推导完整指纹头组(仅 HTTP 链注入, 见 buildHeaders):
 *  - Chromium 系(Chrome/Edge): sec-ch-ua(品牌版本从 UA 提取, 与 UA 同版)+ sec-ch-ua-mobile
 *    (?0/?1 按 UA 移动性)+ sec-ch-ua-platform(按 UA 平台段: Windows/macOS/Linux/Android/iOS);
 *  - Sec-Fetch-*(Chromium/Firefox 导航均发送): Dest: document/Mode: navigate/User: ?1,
 *    Site 按 Referer 与目标 host 关系取 none(直接输入)/same-origin(同站来源)/cross-site;
 *  - Safari 不发送 Client Hints 与 Sec-Fetch-*(Fetch Metadata 不支持) → 一律不注入,
 *    防"Safari UA 带 Chromium 专属头"的反向破绽; Firefox 发送 Sec-Fetch-* 但无 Client Hints;
 *  - Upgrade-Insecure-Requests: 三家浏览器文档导航均发送。
 * 一致性即本能力的核心: Android 移动 UA 必然配 sec-ch-ua-mobile: ?1 + platform "Android"。
 * 注入点纪律: 仅 fetchHttp/fetchViaCurl(HTTP 链)经 buildHeaders({fingerprint:true}) 启用;
 * 裸 Playwright 链刻意不注入 —— 真浏览器自身发送原生 Sec-Fetch-* 与 sec-ch-ua, extraHTTPHeaders
 * 再注入同名头会产生重复头/覆盖冲突(双值头反而可疑), UA 之外的头组交给真浏览器自洽。
 */
const CHROME_VER_RE = /Chrome\/(\d+)/
const EDGE_VER_RE = /Edg(?:e|A|iOS)?\/(\d+)/

/** UA 移动性判定: 池内 iPhone/iPad/Android 与通用 Mobile 标记 */
export function isMobileUa(ua: string): boolean {
  return /iPhone|iPad|Android|Mobile Safari|;\s*Mobile\//.test(ua)
}

/** UA 家族判定(决定头组构成) */
function uaFamilyOf(ua: string): 'chromium' | 'safari' | 'firefox' | 'unknown' {
  if (/Firefox\//.test(ua)) return 'firefox'
  if (/Chrome\/|\bEdg\b/.test(ua)) return 'chromium'
  if (/Safari\//.test(ua)) return 'safari'
  return 'unknown'
}

/** sec-ch-ua-platform 值: 从 UA 平台段推导(Chromium 系才发送, 需与 UA 自洽) */
function uaPlatformHint(ua: string): string {
  if (/Android/.test(ua)) return 'Android'
  if (/iPhone|iPad|iOS|iPhone OS/.test(ua)) return 'iOS'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Mac OS|Macintosh/.test(ua)) return 'macOS'
  if (/CrOS/.test(ua)) return 'Chrome OS'
  if (/X11|Linux/.test(ua)) return 'Linux'
  return 'Windows'
}

/** Accept-Language 按实际 UA 派生 (30-A: 修原硬编码 zh-CN 指纹矛盾):
 *  - 桌面 Windows/Mac/Linux zh-CN 池默认 zh-CN,zh;q=0.9,en;q=0.6 (保持原行为)
 *  - UA 中含 ja 标记 → ja-JP,ja;q=0.9,en;q=0.7 (日文站点)
 *  - UA 中含 en-US 但无 zh → en-US,en;q=0.9 (英文站点)
 *  - 移动端 iPhone/Android 同规则; 其余场景一律回落 zh-CN 池默认
 *  cfg.headers 显式 Accept-Language 仍可覆盖本派生(合并次序保证规则最优先) */
function acceptLanguageForUa(ua: string): string {
  const lower = ua.toLowerCase()
  if (/windows nt 10/.test(lower) || /macintosh/.test(lower) || /linux x86/.test(lower)) {
    // 桌面 — 检测 UA 中的 locale 提示
    if (lower.includes('ja')) return 'ja-JP,ja;q=0.9,en;q=0.7'
    if (lower.includes('en-us') && !lower.includes('zh')) return 'en-US,en;q=0.9'
    return 'zh-CN,zh;q=0.9,en;q=0.6' // zh-CN 池默认
  }
  if (/iphone|android/.test(lower)) {
    if (lower.includes('ja')) return 'ja-JP,ja;q=0.9,en;q=0.7'
    return 'zh-CN,zh;q=0.9,en;q=0.6'
  }
  return 'zh-CN,zh;q=0.9,en;q=0.6'
}

/** 注册域推导(简化版, 无 PSL): 去前导 www. 后取最后两段.
 *  真实"同 site"判定需 public suffix list, 此处仅做"主域相同"启发式匹配 ——
 *  典型场景 a.com→b.a.com / api.example.com→www.example.com 同 site 即可命中,
 *  少量伪同 site(如 co.uk 公共后缀的两不同租户)误命中无反爬损害(Sec-Fetch-Site
 *  同 site 与 cross-site 仅是同源策略的细节差异, 上游 WAF 一般不细化此档校验) */
function registrableDomain(host: string): string {
  let h = host.toLowerCase().replace(/^\./, '')
  // 去前导 www. (单段, 不剥 www2./m. 等运营子域 —— 与浏览器 PSL 后 www 等价语义不同,
  // 但同 site 判定主域相同时 www 与否本就不影响; 此处仅是去掉惯例化运营前缀)
  h = h.replace(/^www\./, '')
  const parts = h.split('.')
  if (parts.length <= 2) return h
  return parts.slice(-2).join('.')
}

/** Sec-Fetch-Site: 按 Referer 与目标 host 关系还原真实导航语义.
 *  27-A: 补 'same-site' 档(注册域相同但 host 不同, 如 a.com→b.a.com) —— 真实 Chrome 在此场景
 *  发送 'same-site', 原实现一律 'cross-site' 是指纹矛盾 */
function secFetchSite(referer: string, targetUrl: string): string {
  if (!referer) return 'none'
  try {
    const rHost = new URL(referer).hostname.toLowerCase()
    const tHost = new URL(targetUrl).hostname.toLowerCase()
    if (rHost === tHost) return 'same-origin'
    if (registrableDomain(rHost) === registrableDomain(tHost)) return 'same-site'
    return 'cross-site'
  } catch {
    return 'none'
  }
}

/** sec-ch-ua Not 品牌串映射(27-A): 真实 Chrome 不同主版本的 Not 品牌字符串演进, 原固定
 *  `"Not:A-Brand";v="24"` 在 Chrome 124+ 已明显过时(Chrome 124+ 用 `"Not/A)Brand";v="8"`,
 *  Chrome 137+ 用 `"Not)A;Brand";v="24.0.0.0"`). 未知主版本回退到最新(137)档
 *  37-A 修正: GREASE 品牌版本号实际取自 {8, 24, 99} 整数集合(Chrome 源码
 *  kGreasedVersionCharacters), "24.0.0.0" 不在集合内即指纹矛盾。改回 "24"(Chrome 137
 *  实测形态), 与真实浏览器口径对齐 */
const SEC_CH_UA_NOT_BRANDS: Record<number, string> = {
  137: '"Not)A;Brand";v="24"',
  136: '"Not)A;Brand";v="24"',
  135: '"Not)A;Brand";v="24"',
  134: '"Not/A)Brand";v="8"',
  130: '"Not/A)Brand";v="8"',
  124: '"Not/A)Brand";v="8"',
  120: '"Not_A Brand";v="8"',
  119: '"Not?A_Brand";v="24"',
  118: '"Not?A_Brand";v="24"',
}
const SEC_CH_UA_NOT_BRANDS_DEFAULT = SEC_CH_UA_NOT_BRANDS[137]
function secChUaNotBrand(chromeMajor: number): string {
  return SEC_CH_UA_NOT_BRANDS[chromeMajor] || SEC_CH_UA_NOT_BRANDS_DEFAULT
}

/** 资源请求 Accept 头按 UA 家族(27-A): Safari<16 不支持 avif, 老 Firefox 不支持 avif ——
 *  全 UA 通用 `image/avif,image/webp` 是指纹. 仅图片类请求(fetchBinary)使用此值,
 *  文档请求保持 buildHeaders 既有 Accept */
function acceptImageForUa(ua: string): string {
  const family = uaFamilyOf(ua)
  if (family === 'safari') return 'image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.7'
  if (family === 'firefox') return 'image/webp,image/apng,image/*,*/*;q=0.8'
  if (family === 'chromium') return 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
  // unknown: 保守无 avif
  return 'image/webp,image/png,image/*;q=0.8,*/*;q=0.5'
}

/** 从 UA 生成完整指纹头组(与 buildHeaders 合并, cfg.headers 可覆盖单项) */
export function fingerprintHeadersFor(ua: string, referer: string, targetUrl: string): Record<string, string> {
  const family = uaFamilyOf(ua)
  const headers: Record<string, string> = {
    'Upgrade-Insecure-Requests': '1',
  }
  // 27-A: Safari 16.4+(2023.3+) 已发送 Sec-Fetch-* —— Safari UA 缺这些头反成指纹.
  // 仅 unknown 家族不注入(无对应真实浏览器形态可参照)
  if (family === 'chromium' || family === 'firefox' || family === 'safari') {
    headers['Sec-Fetch-Dest'] = 'document'
    headers['Sec-Fetch-Mode'] = 'navigate'
    headers['Sec-Fetch-Site'] = secFetchSite(referer, targetUrl)
    headers['Sec-Fetch-User'] = '?1'
  }
  if (family === 'chromium') {
    const cv = ua.match(CHROME_VER_RE)?.[1] || ''
    const ev = ua.match(EDGE_VER_RE)?.[1] || ''
    if (cv) {
      const notBrand = secChUaNotBrand(parseInt(cv, 10))
      const brands = ev
        ? `"Chromium";v="${cv}", "Google Chrome";v="${cv}", "Microsoft Edge";v="${ev}", ${notBrand}`
        : `"Chromium";v="${cv}", "Google Chrome";v="${cv}", ${notBrand}`
      headers['sec-ch-ua'] = brands
      headers['sec-ch-ua-mobile'] = isMobileUa(ua) ? '?1' : '?0'
      headers['sec-ch-ua-platform'] = `"${uaPlatformHint(ua)}"`
    }
    // 61: Priority 头(RFC 9218, Chrome 101+ 文档导航必发) —— `u=0`=urgent, `i`=incremental。
    // 真实 Chrome 在点击链接的文档导航中发 `Priority: u=0, i`; 爬虫缺此头在支持 HTTP/2+
    // 优先级调度的 WAF(如 Cloudflare)侧是可识别指纹。仅 Chromium 系注入(Firefox/Safari
    // 不发 Priority), 与 sec-ch-ua 同族口径
    headers['Priority'] = 'u=0, i'
  }
  return headers
}

// ---------- Cookie 罐 (按域名) ----------
/**
 * 反反爬增强(27-A): 真实浏览器口径的 Cookie 罐, 解析 Set-Cookie 全部属性 + 按域/路径/Secure
 *  过滤发送, 与原先"按 origin 全量收发, 30min TTL 一刀切"实现相比补齐三处反爬缺口:
 *   ① Domain 属性: `Set-Cookie: foo=bar; Domain=.example.com` 从 www.example.com 响应
 *      应存到 example.com 域键下, sub.example.com 请求才能拿到 —— 原实现一律存到响应 origin,
 *      跨子域认证 / cf_clearance 跨子域共享全断, 强制重挑战;
 *   ② Path 属性: `Set-Cookie: foo=bar; Path=/content` 只应发给 /content/* 请求 —— 原实现
 *      不校验 path, 给 /admin 也发, 站点侧 path 隔离 cookie 即指纹;
 *   ③ Max-Age/Expires: cf_clearance Max-Age=7d 等持久 cookie 应按其真实过期时间保存, 30min TTL
 *      仅对无过期属性的 session cookie 生效 —— 原实现 30min 一刀切, 持久 cookie 被强制丢弃,
 *      "session-less" 指纹 + 强制重挑战;
 *   ④ Secure: 仅 HTTPS 请求发送 Secure cookie —— 原实现不区分, http 重定向到 https 升级链
 *      早期 hop 也带 Secure cookie 出去, 反成降级跳指纹;
 *   ⑤ 发送排序: 真浏览器按 Path 长度降序(最具体路径在前) + 创建时间排序 —— 原实现按 Map 插入序,
 *      顺序错即指纹.
 *  API 形状零变化(store/seed/get/count/clear 全保持): 调用方仍传 origin, 内部按需解析为
 *  hostname; get/count 接受 origin 或完整 URL(后者启用 path 过滤).
 */
const COOKIE_SESSION_TTL_MS = 30 * 60 * 1000

interface JarEntry {
  v: string
  at: number
  /** 过期时刻 ms; 0 = session cookie(应用 COOKIE_SESSION_TTL_MS) */
  expiresAt: number
  /** Path 作用域, 默认 '/' */
  path: string
  /** Secure 属性: 仅 HTTPS 请求发送 */
  secure: boolean
  /** 最近访问时刻(LRU 排序用) */
  lastAccessed: number
}

/** Set-Cookie 头解析结果 */
interface ParsedSetCookie {
  name: string
  value: string
  /** 规范化后的 host(去前导点, 小写) */
  domain: string
  path: string
  /** 过期时刻 ms; 0 = session cookie */
  expiresAt: number
  secure: boolean
}

// ---------- 公共后缀拒绝表(轻量 PSL 替代, 无 npm 依赖) ----------
// 反反爬/安全增强(40-C#1): 防跨域 cookie 注入 —— 服务端 evil.com 发
// `Set-Cookie: foo=bar; Domain=bank.com`, jar 若按字面存到 bank.com 域键下,
// 后续 bank.com 请求会带上 foo=bar, 形成跨域 cookie 注入。RFC 6265 §5.3
// step 6 要求 cookie domain 不得为 public suffix; 浏览器对 `Domain=com` 这类
// 拒绝存储。本表覆盖最常见的公共后缀(完整 PSL 9000+ 项不引入 npm 包,
// 仅覆盖高频滥用入口), 命中即拒存 —— 主要风险面(顶级 TLD + 双段 ccTLD)闭合。
const PUBLIC_SUFFIXES_2PART = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'co.jp', 'co.kr', 'com.au', 'com.cn',
  'com.tw', 'com.hk', 'co.in', 'co.nz', 'co.za', 'com.br', 'com.mx', 'com.sg',
  'com.my', 'com.ph', 'com.vn', 'com.ar',
])
const PUBLIC_SUFFIXES_1PART = new Set([
  'com', 'net', 'org', 'edu', 'gov', 'mil', 'int', 'io', 'ai', 'app', 'dev',
  'info', 'biz', 'co', 'me', 'us', 'uk', 'cn', 'jp', 'kr', 'de', 'fr', 'ru',
  'br', 'in', 'au', 'ca', 'tw', 'hk', 'sg',
  // an 轮补: 廉价/滥用 TLD (常用于跨域 cookie 注入)
  'xyz', 'top', 'click', 'work', 'site', 'online', 'shop', 'club', 'store',
  'tech', 'space', 'website', 'page', 'live', 'stream', 'media', 'news',
  'blog', 'art', 'zone', 'world', 'fun', 'host', 'pro', 'link', 'click',
])

/** 判断 domain 是否本身即公共后缀(顶级 TLD 或 ccTLD 二段, 如 "com" / "co.uk").
 *  命中即拒存 cookie / 拒作 cookie 域匹配键, 防 `Domain=com` 这类公共后缀作 cookie 域 */
function isPublicSuffix(domain: string): boolean {
  const d = (domain || '').toLowerCase().replace(/^\./, '')
  if (!d) return false
  if (PUBLIC_SUFFIXES_1PART.has(d)) return true
  if (PUBLIC_SUFFIXES_2PART.has(d)) return true
  return false
}

/** 解析单个 Set-Cookie 头: 取 name=value + Domain/Path/Max-Age/Expires/Secure 属性.
 *  HttpOnly 属性不影响发送(仅约束 JS 访问), 解析时忽略. */
function parseSetCookie(setCookieHeader: string, requestHost: string): ParsedSetCookie | null {
  if (!setCookieHeader) return null
  const parts = setCookieHeader.split(';')
  if (!parts.length) return null
  const pair = parts[0]
  const eq = pair.indexOf('=')
  if (eq <= 0) return null
  const name = pair.slice(0, eq).trim()
  const value = pair.slice(eq + 1).trim()
  if (!name) return null
  const baseHost = (requestHost || '').toLowerCase().replace(/^\./, '')
  let domain = baseHost
  let path = '/'
  let expiresAt = 0
  let secure = false
  let sawMaxAge = false
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i].trim()
    if (!p) continue
    const cIdx = p.indexOf('=')
    const k = (cIdx > 0 ? p.slice(0, cIdx) : p).trim().toLowerCase()
    const v = cIdx > 0 ? p.slice(cIdx + 1).trim() : ''
    if (k === 'domain' && v) {
      domain = v.replace(/^\./, '').toLowerCase()
    } else if (k === 'path' && v) {
      path = v.startsWith('/') ? v : '/'
    } else if (k === 'max-age' && v) {
      const sec = parseInt(v, 10)
      if (Number.isFinite(sec)) {
        if (sec > 0) expiresAt = Date.now() + sec * 1000
        else expiresAt = 1 // 立即过期: 视作已删除
      }
      sawMaxAge = true
    } else if (k === 'expires' && v && !sawMaxAge) {
      // Max-Age 优先于 Expires(RFC 6265 §5.4); 未设 Max-Age 时才解析 Expires
      const t = Date.parse(v)
      if (Number.isFinite(t)) expiresAt = t
    } else if (k === 'secure') {
      secure = true
    }
    // HttpOnly/SameSite 不影响发送语义, 忽略
  }
  // 40-C#1: 公共后缀拒存 —— `Domain=com` / `Domain=co.uk` 这类公共后缀作 cookie 域
  // 是跨域 cookie 注入主入口(RFC 6265 §5.3 step 6 同口径), 命中即拒存, 不入 jar
  if (isPublicSuffix(domain)) return null
  return { name, value, domain, path, expiresAt, secure }
}

/** 请求 URL/host 与 cookie 域是否匹配: 精确相等 OR 请求 host 是 cookie 域的子域 */

/** 请求 path 是否在 cookie path 作用域内: cookie path 是请求 path 的目录前缀 */
function cookiePathMatches(cookiePath: string, reqPath: string): boolean {
  const cp = cookiePath && cookiePath.length > 0 ? cookiePath : '/'
  const rp = reqPath || '/'
  if (cp === '/') return true
  if (!rp.startsWith(cp)) return false
  if (rp === cp) return true
  // 目录边界: cookie path "/content" 匹配 "/content/x" 但不匹配 "/contentfoo"
  if (cp.endsWith('/')) return true
  return rp[cp.length] === '/'
}

class CookieJar {
  /** 键: 规范化 host(去前导点, 小写). 每个域一个独立 jar(name -> entry) */
  private jars = new Map<string, Map<string, JarEntry>>()

  /** 从 origin 字符串("https://www.example.com")或 host 字符串提取 hostname */
  private hostOf(target: string): string {
    if (!target) return ''
    try {
      const u = new URL(target)
      return u.hostname.toLowerCase()
    } catch {
      // 已经是裸 host(无 scheme): 直接小写化
      return target.toLowerCase().replace(/^\./, '')
    }
  }

  /** 解析请求目标: 从 origin 或完整 URL 提取 host/path/secure 三元组 */
  private parseTarget(target: string): { host: string; path: string; secure: boolean } {
    try {
      const u = new URL(target)
      return {
        host: u.hostname.toLowerCase(),
        path: u.pathname || '/',
        secure: u.protocol === 'https:',
      }
    } catch {
      // 裸 host: path 默认 '/', secure 默认 false(发送方需自保证 HTTPS 时传完整 URL)
      return { host: target.toLowerCase().replace(/^\./, ''), path: '/', secure: false }
    }
  }

  /** 条目过期判定: 持久 cookie 按其 expiresAt, session cookie 按 30min TTL */
  private isExpired(e: JarEntry, now: number): boolean {
    if (e.expiresAt > 0) return now >= e.expiresAt
    return now - e.at >= COOKIE_SESSION_TTL_MS
  }

  /** 任务隔离(借鉴关关多任务并行模型): scope 非空时罐键 = `scope\u0000domain`,
   *  同站不同任务的会话互不可见 —— 任务A 的毒化 cookie(cf_clearance 绑错 IP/UA)
   *  不会感染任务B; scope 空 = 共享默认罐(向后兼容 + 浏览器引擎凭证回写)。
   *  serialize/restore 键原样往返, scoped 键持久化后自动保留 */
  private keyOf(scope: string | undefined, domain: string): string {
    return scope ? `${scope}\u0000${domain}` : domain
  }
  private scopeOfKey(key: string): { scope: string; domain: string } {
    const i = key.indexOf('\u0000')
    return i > 0 ? { scope: key.slice(0, i), domain: key.slice(i + 1) } : { scope: '', domain: key }
  }
  private sameDomain(key: string, host: string): boolean {
    const { domain } = this.scopeOfKey(key)
    return domain === host || host.endsWith('.' + domain) || domain.endsWith('.' + host)
  }

  /** 域匹配 + (可选)path 匹配 + (可选)secure 过滤的 cookie 头组装.
   *  按 path 长度降序 + 创建时间升序排序(真实浏览器口径) */
  private assemble(target: string, withPathFilter: boolean, scope?: string): string {
    const { host, path, secure } = this.parseTarget(target)
    if (!host) return ''
    const now = Date.now()
    const matches: Array<{ pathLen: number; at: number; k: string; v: string }> = []
    for (const [key, jar] of this.jars) {
      if (!this.sameDomain(key, host)) continue
      if ((this.scopeOfKey(key).scope || '') !== (scope || '')) continue
      for (const [k, e] of jar) {
        if (this.isExpired(e, now)) { jar.delete(k); continue }
        if (e.secure && !secure) continue
        if (withPathFilter && !cookiePathMatches(e.path, path)) continue
        e.lastAccessed = now
        matches.push({ pathLen: e.path.length, at: e.at, k, v: e.v })
      }
    }
    if (!matches.length) return ''
    // path 长度降序(最具体路径在前) + 创建时间升序(同长度时旧 cookie 在前, 浏览器实际行为)
    matches.sort((a, b) => b.pathLen - a.pathLen || a.at - b.at)
    return matches.map((m) => `${m.k}=${m.v}`).join('; ')
  }

  get(target: string, scope?: string): string {
    return this.assemble(target, true, scope)
  }

  /** 当前域名已存(未过期)cookie 数(用于判断本次响应是否刚种下新 Cookie).
   *  不做 path 过滤: 任何刚被种下的 cookie 都应被计入 delta, 即使本次请求 path 不匹配 */
  count(target: string, scope?: string): number {
    const { host } = this.parseTarget(target)
    if (!host) return 0
    let n = 0
    const now = Date.now()
    for (const [key, jar] of this.jars) {
      if (!this.sameDomain(key, host)) continue
      if ((this.scopeOfKey(key).scope || '') !== (scope || '')) continue
      for (const [k, e] of jar) {
        if (this.isExpired(e, now)) { jar.delete(k); continue }
        n++
      }
    }
    return n
  }

  store(origin: string, setCookieHeaders: string[], scope?: string) {
    if (!setCookieHeaders?.length) return
    const baseHost = this.hostOf(origin)
    if (!baseHost) return
    for (const raw of setCookieHeaders) {
      const parsed = parseSetCookie(raw, baseHost)
      if (!parsed) continue
      const jarKey = this.keyOf(scope, parsed.domain)
      // 立即过期(Max-Age=0 / Expires 在过去): 视作删除指令, 删 jar 中同名条目
      if (parsed.expiresAt === 1) {
        const jar = this.jars.get(jarKey)
        if (jar) jar.delete(parsed.name)
        continue
      }
      let jar = this.jars.get(jarKey)
      if (!jar) { jar = new Map(); this.jars.set(jarKey, jar) }
      jar.set(parsed.name, {
        v: parsed.value,
        at: Date.now(),
        expiresAt: parsed.expiresAt,
        path: parsed.path,
        secure: parsed.secure,
        lastAccessed: Date.now(),
      })
    }
  }

  /** 种入规则配置的 cookie 字符串(cfg.cookies 形态: "k1=v1; k2=v2"),
   *  无属性 —— 按 session cookie 处理(30min TTL, path='/', 非 secure) */
  seed(origin: string, cookieStr?: string, scope?: string) {
    if (!cookieStr) return
    const baseHost = this.hostOf(origin)
    if (!baseHost) return
    const jarKey = this.keyOf(scope, baseHost)
    let jar = this.jars.get(jarKey)
    if (!jar) { jar = new Map(); this.jars.set(jarKey, jar) }
    for (const pair of cookieStr.split(';')) {
      const idx = pair.indexOf('=')
      if (idx > 0) {
        const k = pair.slice(0, idx).trim()
        const v = pair.slice(idx + 1).trim()
        if (k) jar.set(k, { v, at: Date.now(), expiresAt: 0, path: '/', secure: false, lastAccessed: Date.now() })
      }
    }
  }

  /** 清空指定 host 的罐: 删除所有匹配域(host 本身 + 子域 + 父域)的条目.
   *  403+陈旧会话场景需把 cf_clearance 等会话 cookie 一并清掉, 父域 Domain 属性扩展的
   *  cookie 也要清掉(否则 clear(www.example.com) 后 example.com 域键下仍有同名 cookie) */
  clear(origin: string, scope?: string) {
    const host = this.hostOf(origin)
    if (!host) return
    for (const [key, jar] of this.jars) {
      if ((this.scopeOfKey(key).scope || '') !== (scope || '')) continue
      if (this.sameDomain(key, host)) {
        jar.clear()
        if (jar.size === 0) this.jars.delete(key)
      }
    }
  }

  /** 37-A: 序列化为可 JSON 化结构(用于持久化到 data/cookies.json).
   *  仅持久化未过期条目; 过期条目惰性清出. 结构版本化便于后续字段演进 */
  serialize(): { version: 1; jars: Record<string, Record<string, JarEntry>> } {
    const out: Record<string, Record<string, JarEntry>> = {}
    const now = Date.now()
    for (const [host, jar] of this.jars) {
      const hostOut: Record<string, JarEntry> = {}
      for (const [name, e] of jar) {
        // 持久化时跳过已过期条目(惰性清出, 减少磁盘体积 + 重启后无需再清)
        if (this.isExpired(e, now)) continue
        hostOut[name] = {
          v: e.v,
          at: e.at,
          expiresAt: e.expiresAt,
          path: e.path,
          secure: e.secure,
          lastAccessed: e.lastAccessed,
        }
      }
      if (Object.keys(hostOut).length) out[host] = hostOut
    }
    return { version: 1, jars: out }
  }

  /** 37-A: 从 serialize() 输出结构恢复 cookie 罐(启动时加载).
   *  容错: 脏/缺字段/类型错一律跳过该条目, 不抛错; 持久化结构版本不匹配时静默不加载.
   *  仅在新进程新 CookieJar 实例上调用, 防止覆盖运行时新种下的 cookie */
  restore(data: unknown): void {
    if (!data || typeof data !== 'object') return
    const d = data as { version?: unknown; jars?: unknown }
    if (d.version !== 1) return
    const jarsData = d.jars
    if (!jarsData || typeof jarsData !== 'object') return
    const now = Date.now()
    for (const [host, jarRaw] of Object.entries(jarsData as Record<string, unknown>)) {
      if (!jarRaw || typeof jarRaw !== 'object') continue
      const hostKey = host.toLowerCase().replace(/^\./, '')
      if (!hostKey) continue
      const jarMap = new Map<string, JarEntry>()
      for (const [name, entryRaw] of Object.entries(jarRaw as Record<string, unknown>)) {
        if (!entryRaw || typeof entryRaw !== 'object') continue
        const e = entryRaw as Record<string, unknown>
        if (typeof e.v !== 'string') continue
        const at = typeof e.at === 'number' && Number.isFinite(e.at) ? e.at : now
        const expiresAt = typeof e.expiresAt === 'number' && Number.isFinite(e.expiresAt) ? e.expiresAt : 0
        // 恢复时跳过已过期条目(磁盘上记录的是当时未过期, 加载时可能已过期)
        const restored: JarEntry = {
          v: e.v,
          at,
          expiresAt,
          path: typeof e.path === 'string' && e.path.length > 0 ? e.path : '/',
          secure: !!e.secure,
          lastAccessed: typeof e.lastAccessed === 'number' && Number.isFinite(e.lastAccessed) ? e.lastAccessed : now,
        }
        if (this.isExpired(restored, now)) continue
        jarMap.set(name, restored)
      }
      if (jarMap.size) this.jars.set(hostKey, jarMap)
    }
  }
}
const globalForJar = globalThis as unknown as { __novelCookieJar_v4?: CookieJar }
// 版本化缓存键: dev 热更新时旧进程实例可能缺少新方法/旧条目结构(v3 纯 {v,at} 无 Domain/Path
// 解析, 复用会让新代码读到旧条目缺字段 —— v4 内部存储结构变化, 强制重建实例)
// 37-A: validJar 增 serialize/restore 检查 —— 旧 v4 实例(27-A 轮的) 缺这俩方法, 复用会让
// 周期落盘调用 cookieJar.serialize() 抛 TypeError; 检测到即重建实例(并从磁盘加载)
function validJar(j: CookieJar | undefined): j is CookieJar {
  return !!j
    && typeof j.count === 'function'
    && typeof j.store === 'function'
    && typeof j.clear === 'function'
    && typeof (j as CookieJar).serialize === 'function'
    && typeof (j as CookieJar).restore === 'function'
}
const __isNewCookieJar = !validJar(globalForJar.__novelCookieJar_v4)
export const cookieJar = __isNewCookieJar
  ? new CookieJar()
  : globalForJar.__novelCookieJar_v4!
globalForJar.__novelCookieJar_v4 = cookieJar

// ---------- 37-A: Cookie 持久化(反反爬增强) ----------
// 场景: CookieJar 原内存态, 进程重启即丢 cf_clearance 等挑战凭证, 强制重走 CF 挑战链;
// 持久化到 data/cookies.json 后, 重启可恢复 cookie 罐, 跨重启维持会话连续性。
// 设计要点:
//  - 同步加载(启动时): fs.readFileSync 一次性读盘, 防首请求缺 cookie 触发挑战;
//  - 仅新 CookieJar 实例(新进程)加载, 复用旧实例(dev 热重载)时不加载避免覆盖运行时新 cookie;
//  - 周期 5min 落盘(setInterval, unref 不阻进程退出), 跳过空罐避免创建空文件;
//  - 定时器挂 globalThis 防 dev 热重载多实例各启一个;
//  - 全程 try/catch: 文件不存在/损坏/无权限/磁盘满等 I/O 失败静默, 不影响采集主链路
const COOKIE_PERSIST_PATH = (() => {
  try {
    return join(process.cwd(), 'data', 'cookies.json')
  } catch {
    return 'data/cookies.json'
  }
})()
const COOKIE_PERSIST_INTERVAL_MS = 5 * 60 * 1000

// 同步加载(启动时一次性, 防首请求缺 cookie)
if (__isNewCookieJar) {
  try {
    const raw = readFileSync(COOKIE_PERSIST_PATH, 'utf8')
    if (raw && raw.length > 0) {
      cookieJar.restore(JSON.parse(raw))
    }
  } catch { /* 文件不存在/损坏/无权限: 静默 */ }
}

// 周期落盘(单例定时器挂 globalThis, 防 dev 热重载多实例各启)
const globalForCookiePersist = globalThis as unknown as { __novelCookiePersistTimer_v1?: ReturnType<typeof setInterval> }
if (!globalForCookiePersist.__novelCookiePersistTimer_v1) {
  try {
    const timer = setInterval(() => {
      try {
        const data = cookieJar.serialize()
        // 跳过空罐: 不创建无意义空文件, 也避免首次启动空文件覆盖已有文件
        if (!data.jars || Object.keys(data.jars).length === 0) return
        try { mkdirSync(dirname(COOKIE_PERSIST_PATH), { recursive: true }) } catch { /* 已存在 */ }
        // 原子写: 先写 .tmp 再 rename, 防进程崩溃中途写半截损坏文件
        const tmpPath = COOKIE_PERSIST_PATH + '.tmp'
        writeFileSync(tmpPath, JSON.stringify(data))
        try {
          renameSync(tmpPath, COOKIE_PERSIST_PATH)
        } catch {
          // rename 失败(跨设备/权限): 退回直接写目标(已是合理 fallback, .tmp 残留 GC 由下次覆盖)
          try { writeFileSync(COOKIE_PERSIST_PATH, JSON.stringify(data)) } catch { /* ignore */ }
        }
      } catch { /* 序列化/写盘失败: 静默, 不影响采集 */ }
    }, COOKIE_PERSIST_INTERVAL_MS)
    ;(timer as unknown as { unref?: () => void }).unref?.()
    globalForCookiePersist.__novelCookiePersistTimer_v1 = timer
  } catch { /* setInterval 不可用: 静默 */ }
}

// ---------- 编码识别 ----------
function stripBom(s: string): string {
  // 去 UTF-8 BOM(\uFEFF): 避免首段隐形字符污染标题匹配/正文开头
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function decodeBuffer(buf: ArrayBuffer, contentType?: string): string {
  let charset = ''
  const ct = contentType || ''
  // 兼容 charset="gb2312" / charset='gbk' 引号变体(原正则遇到引号即失配, 编码退化为 utf8 产生乱码)
  const m1 = ct.match(/charset\s*=\s*["']?([\w-]+)/i)
  if (m1) charset = m1[1]
  const head = Buffer.from(buf.slice(0, 2048))
  if (!charset) {
    const headStr = head.toString('latin1')
    const m2 = headStr.match(/<meta[^>]+charset=["']?([\w-]+)/i)
    if (m2) charset = m2[1]
    else if (headStr.includes('charset=gb')) charset = 'gbk'
  }
  charset = charset.toLowerCase()
  if (!charset || charset === 'utf-8' || charset === 'utf8') {
    try { return stripBom(new TextDecoder('utf-8', { fatal: false }).decode(buf)) } catch { return stripBom(Buffer.from(buf).toString('utf8')) }
  }
  // encodingExists 兜底: 非法/未知名编码(如 x-mac-cyrillic)退回 utf8, 不让 iconv 抛错
  if (iconv.encodingExists(charset)) {
    return stripBom(iconv.decode(Buffer.from(buf), charset))
  }
  return stripBom(Buffer.from(buf).toString('utf8'))
}

// ---------- JS 跳转挑战识别 ----------
/**
 * 判定"JS跳转挑战壳"页:
 *  - 内容 <1200 字 且 含 window.location / location.href / location.replace 等跳转脚本
 *  - 或含 http-equiv="refresh" 且内容很短(<1200)
 * 典型: 反爬中间页只输出一段脚本跳到真实地址 / 首次访问种 Cookie 后刷新
 */
export function isJsChallenge(html: string): boolean {
  if (!html) return false
  const s = html.trim()
  if (!s || s.length >= 1200) return false
  const hasRedirect = /window\.location\s*[.[]|location\.href\s*=|location\.replace\s*\(|location\.assign\s*\(/.test(s)
  const hasRefresh = /http-equiv\s*=\s*["']?refresh/i.test(s)
  return hasRedirect || hasRefresh
}

// ---------- 验证码/拦截特征 ----------
const BLOCK_MARKERS = [
  'captcha', 'verify', '验证码', '安全验证', '滑动验证', '人机验证',
  'access denied', 'forbidden', '请开启javascript', 'enable javascript',
  'just a moment', 'cf-browser-verification', 'checking your browser',
  'cf-chl', 'challenge-platform', 'cf_chl_', 'attention required',
  // 反反爬升级(2025): 补现代反爬服务通用特征词 —— 源站陆续接入 DataDome/Akamai/PerimeterX/
  // 加速乐/极验/网易易盾/阿里/腾讯验证码, 原标记库只覆盖 CF, 漏判这些服务的挑战页
  'datadome', 'px-captcha', 'pxhd', '_px', 'abck', 'bm_sz', 'kasada', 'cdsjs',
  'jiasule', '加速乐', 'geetest', 'gt.js', 'yd_dvc', 'nc_', 'aliyun_captcha',
  'tcaptcha', 't.captcha.qq.com', 'idv.tenpay.com', '验证码', '滑块验证',
  '请完成验证', '点击验证', '机器人验证', 'bot check', 'human verification',
  '请拖动滑块', '拖动下方滑块', '请按住滑块', '安全检测', '访问验证',
]
/** 结构化挑战标记: 命中即判拦, 不适用"长页面+正常标题"豁免
 *  修复: 与 obscura.looksLikeChallenge 对齐(补 cf-turnstile/ddos-guard 及 CF 中文 Turnstile
 *  页特征)——原先 HTTP 引擎遇到 5165.org 那种中文盾页会漏判为正常内容直接入库 */
const STRONG_BLOCK_MARKERS = [
  'just a moment', 'cf-browser-verification', 'cf-chl', 'challenge-platform',
  'cf_chl_', 'checking your browser', 'attention required',
  'cf-turnstile', 'ddos-guard', 'challenge.js',
  '正在进行安全验证', '本网站使用安全服务',
  // 繁体变体(ixdzs 系"請稍等，正在進行安全驗證..."盾页)与"正在验证浏览器"标题站
  // ——原先只配简体, 繁体盾页被漏判为正常内容直接入库
  '正在進行安全驗證', '正在驗證瀏覽器', '正在验证浏览器', '安全驗證',
  // 反反爬升级(2025): 强挑战服务签名(命中即判拦, 不豁免)
  // DataDome: 法国反爬服务, 中文小说站渐多接入; 挑战页含 datadome.js / dd-key / DataDome 标识
  'datadome.js', 'dd-key', 'datadome.co',
  // Akamai Bot Manager: _abck cookie + sensor 挑战; 挑战页含 akamaized/sensor
  'akamaized.net', '_abck', 'akamai_bot', 'bm_sz',
  // PerimeterX/HUMAN: px-captcha / px-block / _pxhd
  'px-captcha', 'px-block', 'pxcdn.net', 'perimeterx',
  // Kasada: 异步 JS 挑战, 含 cdsjs/kasada
  'kasada', 'cdsjs.net',
  // 加速乐(jiasule): 国内 CDN 反爬, 挑战页含 jiasule / 加速乐
  'jiasule', '加速乐',
  // 极验(geetest): 滑块/点选验证
  'geetest', 'gt.js', 'geeTest',
  // 网易易盾
  'yd_dvc', 'dun.163.com',
  // 阿里验证(滑块)
  'nc_', 'aliyun_captcha', 'nocaptcha',
  // 腾讯防水墙
  'tcaptcha', 't.captcha.qq.com',
]

function hasNormalTitle(html: string): boolean {
  const m = html.match(/<title[^>]*>([\s\S]{1,300}?)<\/title>/i)
  if (!m) return false
  const t = m[1].trim().toLowerCase()
  if (t.length < 2) return false
  // 修复: 补 '请稍候/请稍後'(CF 中文盾页标题)——原先这类标题被当正常标题豁免, 盾页被当正文
  const bad = ['just a moment', 'attention required', 'access denied', 'forbidden', '请开启', '验证', '请稍候', '请稍後', '403', '404']
  return !bad.some((k) => t.includes(k))
}

export function looksBlocked(html: string): boolean {
  if (!html) return true
  // 用 isJsChallenge 区分: 极短 JS 跳转壳直接判拦
  if (isJsChallenge(html)) return true
  // aaawz 类纯 JSON API 站业务错误体(HTTP 200 + 整体为短 JSON 对象且带非零/非空 error 字段,
  // 实测 {"error":"获取数据失败"} / {"error":"1"}): 解析器取不出任何字段, 属"形似成功实为
  // 失败" —— 纳入拦截判定让既有重试/浏览器升级链生效(auto 引擎升级 browser 后同源重取,
  // 天然换窗口重试; 实测同 URL 半数窗口返回真实数据)。判据从严: 仅整体 JSON.parse 成功的
  // 对象体(数组/带 data 的正常响应/HTML 均不命中), error 须为非空字符串/非零数字/true
  // ({"error":0,"data":…} 是"无错误"语义, 不判拦)
  if (html.length < 4096) {
    try {
      const j = JSON.parse(html) as Record<string, unknown>
      if (j && typeof j === 'object' && !Array.isArray(j) && 'error' in j && Object.keys(j).length <= 5) {
        const err = j.error
        if ((typeof err === 'number' && err !== 0) || (typeof err === 'string' && err.trim() !== '') || err === true) return true
      }
    } catch { /* 非纯 JSON 体 */ }
  }
  const lower = html.toLowerCase()
  // CF JS Detections 脚本(challenge-platform/scripts/jsd/main.js)是 Bot Management 下
  // 正常页面普遍内嵌的探测脚本, 不代表当前是挑战页 —— 页面有正常标题且足够长时豁免,
  // 否则真实内容页(101kks 实测)被永久拒收
  // au 轮补: challenge-platform/scripts/precursor 也是 Bot Management 正常页面内嵌脚本,
  // 与 jsd 同语义, 豁免口径一致 (cuoceng.com 实测被误拦)
  const jsdBenign = (lower.includes('challenge-platform/scripts/jsd') || lower.includes('challenge-platform/scripts/precursor')) && html.length >= 1200 && hasNormalTitle(html)
  // 同理: /cdn-cgi/ 是 CF CDN 正常资源路径 (rocket-loader/content 等), 非挑战特征;
  // 含正常标题且足够长时豁免
  const cdnCgiBenign = lower.includes('/cdn-cgi/') && html.length >= 1200 && hasNormalTitle(html) && jsdBenign
  // 强挑战特征(CF 等): jsdBenign/cdnCgiBenign 豁免后, 其余强标记仍判拦
  if (!jsdBenign && !cdnCgiBenign && STRONG_BLOCK_MARKERS.some((k) => lower.includes(k))) return true
  // 保留原规则: 极短内容视为被拦
  if (html.length < 200) return true
  // 含正常 <title> 且长度 >= 1200 的页面视为正常内容页,
  // 不因正文/导航提及"验证码/verify/enable javascript"等词误判
  if (html.length >= 1200 && hasNormalTitle(html)) return false
  return BLOCK_MARKERS.some((k) => lower.slice(0, 4000).includes(k))
}

/** 反反爬升级(2025): 响应头层挑战检测 —— looksBlocked 只看 HTML 体, 漏判"200 + 挑战头"场景。
 *  源站升级后常见: CF Bot Management 返回 200 但带 cf-mitigated: challenge 头;
 *  Akamai 种 _abck cookie; DataDome 种 datadome cookie; PerimeterX 带 x-px-captcha。
 *  命中即视作挑战, 抛 status=403 + bodyHtml 走既有挑战重试/浏览器升级链路。
 *  headers 兼容 Headers 实例与 Record<string,string> */
export function isChallengeByHeaders(status: number, headers: Headers | Record<string, string> | null | undefined): boolean {
  if (!headers) return false
  const get = typeof (headers as Headers).get === 'function'
    ? (k: string) => (headers as Headers).get(k) || ''
    : (k: string) => (headers as Record<string, string>)[k.toLowerCase()] || ''
  // CF Bot Management: cf-mitigated 头明确标注 challenge/blocked
  const cfMit = get('cf-mitigated').toLowerCase()
  if (cfMit === 'challenge' || cfMit === 'block') return true
  const server = get('server').toLowerCase()
  const sc = get('set-cookie')
  // CF 403/503 + server: cloudflare → 挑战(无 cf-mitigated 头的兜底)
  if ((status === 403 || status === 503) && server.includes('cloudflare')) return true
  // Akamai Bot Manager: _abck cookie 种入(传感器挑战)
  if (sc.includes('_abck')) return true
  // DataDome: datadome cookie 种入
  if (sc.toLowerCase().includes('datadome')) return true
  // PerimeterX/HUMAN: x-px-captcha 响应头
  if (get('x-px-captcha')) return true
  // Kasada: x-kasada-* 头
  if (get('x-kasada-challenge')) return true
  return false
}

// ---------- 浏览器渲染 (Playwright, 惰性加载) ----------
let browserAvailable: boolean | null = null
let browserCheckedAt = 0
let pwModule: any = null
/** 探测失败的重新检查间隔: 原先 false 永久缓存, chromium 后装好/瞬时故障后引擎永远不可用 */
const BROWSER_PROBE_RETRY_MS = 60_000

/** 每域 UA 钉扎: 同域连续请求保持同一 UA —— Cookie 罐是按域共享的, 若每个章节都换 UA,
 *  "同一会话 UA 跳变"本身就是一个典型爬虫特征; 整轮失败时清除钉扎, 下次调用换新身份
 *  27-A: 改 Map<string,{ua,lastAccessed}> —— 原 200 域满 `clear()` 全清会让 199 个进行中
 *  会话的钉扎 UA 丢失, 下次请求换新 UA 与已存 cookie 不自洽. 改为按 lastAccessed LRU
 *  淘汰最旧 20%(40 条), 进行中的活跃域不会被淘汰 */
interface DomainUaEntry { ua: string; lastAccessed: number }
const globalForUa = globalThis as unknown as { __novelDomainUa_v3?: Map<string, DomainUaEntry> }
const domainUa: Map<string, DomainUaEntry> = globalForUa.__novelDomainUa_v3 || new Map()
globalForUa.__novelDomainUa_v3 = domainUa
const DOMAIN_UA_CAP = 200

function domainUaTrim(): void {
  if (domainUa.size <= DOMAIN_UA_CAP) return
  // 27-A: LRU 淘汰最旧 20%(按 lastAccessed 升序, 删前 20%)
  const evict = Math.max(1, Math.floor(DOMAIN_UA_CAP * 0.2))
  const sorted = Array.from(domainUa.entries()).sort((a, b) => a[1].lastAccessed - b[1].lastAccessed)
  for (let i = 0; i < evict && i < sorted.length; i++) domainUa.delete(sorted[i][0])
}

/** UA 域钉扎任务隔离键: scope 非空时 = `scope\u0000domain`(与 cookie 罐同口径) */
function uaKey(cfg: FetchConfig, domain: string): string {
  return cfg.scope ? `${cfg.scope}\u0000${domain}` : domain
}

function pickUaFor(domain: string, cfg: FetchConfig): string {
  if (cfg.uaMode === 'custom' && cfg.customUa) return cfg.customUa
  // 任务隔离: UA 域钉扎键按 cfg.scope 命名空间隔离(与 cookie 罐同口径)
  const pinned = domain ? domainUa.get(uaKey(cfg, domain)) : undefined
  if (pinned) {
    // ff-b uaMode=mobile/desktop: 钉扎 UA 与请求类别不符(模式在线切换)时重选,
    // 防止"desktop 模式拿到上一次 mobile 钉扎的 iPhone UA"自相矛盾
    const keep = cfg.uaMode !== 'mobile' && cfg.uaMode !== 'desktop'
      || isMobileUa(pinned.ua) === (cfg.uaMode === 'mobile')
    if (keep) {
      pinned.lastAccessed = Date.now()
      return pinned.ua
    }
  }
  // ff-b: mobile/desktop 两档 = 池内移动/桌面子集随机(同域钉扎语义不变);
  // rotate/fixed 维持全池随机
  let ua: string
  if (cfg.uaMode === 'mobile' || cfg.uaMode === 'desktop') {
    const subset = UA_POOL.filter((u) => isMobileUa(u) === (cfg.uaMode === 'mobile'))
    ua = subset.length ? subset[Math.floor(Math.random() * subset.length)] : randomUa()
  } else {
    ua = randomUa()
  }
  if (domain) {
    if (domainUa.size >= DOMAIN_UA_CAP) domainUaTrim()
    domainUa.set(uaKey(cfg, domain), { ua, lastAccessed: Date.now() })
  }
  return ua
}

/**
 * 59-A: 被拦截时换 UA 家族重试 —— 站点 WAF 可能按 UA 家族(Chromium/Firefox/Safari)做
 * 指纹封锁, 同家族 UA 换版本号无效。本函数从【不同家族】子池随机选一条 UA, 并更新
 * 域钉扎让后续请求继承新家族(直到下次整轮失败再换)。
 * - 当前 UA 家族 = chromium → 从 firefox+safari 子池随机
 * - 当前 UA 家族 = firefox → 从 chromium+safari 子池随机
 * - 当前 UA 家族 = safari/unknown → 从 chromium+firefox 子池随机
 * - mobile/desktop 模式: 在目标家族内再按移动性过滤(与 pickUaFor 同口径)
 * - 钉扎更新: domainUa.set(domain, {ua, now}) —— 下次 pickUaFor 命中钉扎复用新 UA
 * 返回新 UA 字符串; 池中无其他家族时回退到全池随机(不硬断重试链)
 */
function pickUaFromDifferentFamily(domain: string, currentUa: string, cfg: FetchConfig): string {
  if (cfg.uaMode === 'custom' && cfg.customUa) return cfg.customUa // 自定义 UA 不轮换
  const currentFamily = uaFamilyOf(currentUa)
  // 目标家族 = 全部家族减当前家族
  const candidates = UA_POOL.filter((u) => uaFamilyOf(u) !== currentFamily)
  // mobile/desktop 模式: 在候选内再按移动性过滤
  let pool = candidates
  if (cfg.uaMode === 'mobile' || cfg.uaMode === 'desktop') {
    const subset = candidates.filter((u) => isMobileUa(u) === (cfg.uaMode === 'mobile'))
    pool = subset.length ? subset : candidates // 候选内无目标移动性时回退到候选全集
  }
  const ua = pool.length ? pool[Math.floor(Math.random() * pool.length)] : randomUa()
  if (domain) {
    if (domainUa.size >= DOMAIN_UA_CAP) domainUaTrim()
    domainUa.set(uaKey(cfg, domain), { ua, lastAccessed: Date.now() })
  }
  return ua
}

export async function checkBrowser(): Promise<boolean> {
  // 失败结果只缓存 60s: 防瞬时异常把裸 Playwright 降级路径永久判死; 成功结果仍永久缓存
  if (browserAvailable === true) return true
  if (browserAvailable === false && Date.now() - browserCheckedAt < BROWSER_PROBE_RETRY_MS) return false
  try {
    pwModule = await import('playwright')
    const { chromium } = pwModule
    await chromium.launch({ headless: true, args: ['--no-sandbox'] }).then((b: any) => b.close())
    browserAvailable = true
  } catch (e: any) {
    console.warn('[fetcher] playwright chromium unavailable:', e?.message?.slice(0, 120))
    browserAvailable = false
  }
  browserCheckedAt = Date.now()
  return browserAvailable
}

/**
 * 浏览器渲染入口: 优先 Obscura(--stealth 隐身模式: 指纹随机化 + 挑战自动等待 + Cookie 回传),
 * Obscura 不可用或渲染抛错时, 降级回裸 Playwright 直连(renderWithBrowserRaw)。
 * 出口代理(dd-a): 配置了代理且目标非回环时跳过 Obscura 直接走裸 Playwright 专用 launch
 * —— Obscura 单例页面池不支持代理(支持矩阵见代理池段注释), 而裸路径每次请求独立
 * launch, per-context proxy 无槽位复用串扰面。选路统一经 pickProxyFor 单一函数
 */
async function renderWithBrowser(url: string, cfg: FetchConfig, ua: string): Promise<string> {
  if (pickProxyFor(url, cfg)) return renderWithBrowserRaw(url, cfg, ua)
  try {
    if (await checkObscuraAvailable()) {
      const res = await obscuraFetch(url, {
        userAgent: ua,
        timeout: cfg.timeout,
        waitSelector: cfg.waitSelector,
        waitMs: cfg.waitMs,
        // 点击展开懒加载内容("点击展开全部目录"交互型站点)
        clickSelector: cfg.clickSelector,
        // 渲染稳定化: AJAX 站点在 waitMs 后仍可能继续注入内容(章节列表/段落组装),
        // 上限取 max(6s, waitMs), 稳定后提前退出
        settleMs: Math.max(6000, cfg.waitMs || 0),
        // 27-A: 整体预算透传 cfg.timeout, Obscura 内部按比例分给 goto/challenge/settle
        // 防止单阶段超时累加导致引擎延迟 3x cfg.timeout
        totalBudgetMs: cfg.timeout && cfg.timeout > 0 ? cfg.timeout : 30000,
      })
      // 浏览器引擎拿到的挑战凭证(cf_clearance 等)写回 CookieJar —— 打通 HTTP 引擎后续直连
      if (res.cookies.length) cookieJar.store(originHost(url), res.cookies, cfg.scope)
      return res.html
    }
  } catch (e: any) {
    console.warn('[fetcher] Obscura 渲染失败, 降级裸 Playwright:', e?.message?.slice(0, 120))
  }
  return renderWithBrowserRaw(url, cfg, ua)
}

/** 裸 Playwright 直连渲染(降级路径, 原 renderWithBrowser 实现)
 *  出口代理(dd-a): 目标非回环且配置了代理时, launch 挂占位全局 proxy(chromium 逐
 *  context 覆盖的前提, Playwright 文档: 所有 context 覆盖后全局值永不使用, 可为任意串)
 *  + newContext 注入真实代理(per-context, 本浏览器实例仅本请求专用, 无共享串扰);
 *  无代理时保持原样 launch(零回归)
 *  27-A: 视口/移动性/触屏从 UA 派生(原硬编码 1366x768 + 无 hasTouch, 移动 UA 配桌面视口是
 *  死指纹) —— 与 Obscura 路径同一份 randomFingerprint 自洽 */
async function renderWithBrowserRaw(url: string, cfg: FetchConfig, ua: string): Promise<string> {
  if (!pwModule) {
    const ok = await checkBrowser()
    if (!ok) throw new Error('浏览器渲染引擎不可用(未安装playwright/chromium), 请使用HTTP引擎')
  }
  const { chromium } = pwModule
  const proxy = pickProxyFor(url, cfg)
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
    ...(proxy ? { proxy: { server: 'http://per-context-placeholder' } } : {}),
  })
  const timeoutMs = cfg.timeout && cfg.timeout > 0 ? cfg.timeout : 20000
  // 27-A: 视口/移动性/触屏按 UA 派生, 与 Obscura 路径同一份 randomFingerprint 自洽
  const fp = randomFingerprint({ userAgent: ua })
  // 51-A: ctx 声明在 try 外, finally 显式 close —— 原实现 ctx 仅在成功路径 close, page.goto /
  // waitForSelector / waitForTimeout / content 抛错时 ctx 不显式关闭(虽 browser.close 会杀进程,
  // 但 ctx 持有的 CDP session / 内存对象 GC 前不释放, 长跑高并发裸 Playwright 路径下累积);
  // 显式 close 后 ctx=null 标记已关, finally 双重保险
  let ctx: Awaited<ReturnType<typeof browser.newContext>> | null = null
  try {
    ctx = await browser.newContext({
      userAgent: ua,
      viewport: fp.viewport,
      isMobile: fp.mobile,
      hasTouch: fp.mobile,
      deviceScaleFactor: fp.deviceScaleFactor,
      locale: fp.locale,
      timezoneId: fp.timezoneId,
      extraHTTPHeaders: buildHeaders(url, cfg, ua),
      ...(proxy ? { proxy: playwrightProxyParts(proxy) } : {}),
    })
    // 反自动化检测脚本
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
    })
    // hh-d2: 身份脚本(UA 参数化) —— UA/platform/vendor/maxTouchPoints/userAgentData/WebGL 按
    // UA 身份逐 frame 自洽(与 Obscura 隐身栈同一份实现, 降级路径不降指纹)
    await ctx.addInitScript(buildIdentityInitScript(ua))
    const page = await ctx.newPage()
    // hh-d2: CDP Network.setUserAgentOverride(+userAgentMetadata) 让网络层 sec-ch-ua* 头与
    // UA 字符串三方自洽(含移动分支); 与 Obscura 同一 helper, 失败容忍(JS 面仍有身份脚本)
    await applyUaCdpOverride(page, ua)
    if (cfg.waitSelector) {
      // SPA hash URL(如 aaawz #/read/...): domcontentloaded 可能因 SPA 多次异步导航不稳定;
      // 'commit' 只等导航收到响应头(最轻量), 后续 waitForSelector 等 SPA 渲染目标元素
      await page.goto(url, { waitUntil: 'commit', timeout: timeoutMs }).catch(() => {})
      try { await page.waitForSelector(cfg.waitSelector, { timeout: cfg.waitMs || 8000 }) } catch { /* 容忍 */ }
    } else {
      await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs }).catch(async () => {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
      })
    }
    if (cfg.waitMs) await page.waitForTimeout(cfg.waitMs)
    // 点击展开懒加载内容(与 Obscura 路径对齐, 裸 Playwright 降级路径同样支持);
    // gg: 主 frame+跨域 iframe 全遍历(挑战复选框在跨域 iframe 内, dd-d 缺口补齐),
    // 找不到元素静默跳过语义不变
    if (cfg.clickSelector) {
      const clicked = await clickSelectorAnywhere(page, cfg.clickSelector)
      if (clicked) await page.waitForTimeout(1200)
    }
    // JSON/纯文本响应适配(aaawz 类纯 JSON API 站): Chromium 对 JSON/text/plain 响应
    // 包 <pre> 渲染, page.content() 产物以 '<' 开头, parseJsonBody 读不出 —— 命中
    // document.contentType JSON/text 时改用页面同源 fetch 回传原始响应体(浏览器 TLS 栈,
    // 与 fontmap.downloadFontViaBrowser / verify browserFetchText 同策略, 实测可过该站
    // TLS 指纹拦截); 判定未命中再走 content(), HTML/SPA 站行为零变化
    const ctype = await page.evaluate(() => document.contentType || '').catch(() => '')
    if (/^application\/([a-z.]+\+)?json|^text\/plain/i.test(ctype)) {
      const raw = await page.evaluate(async (u) => {
        try { return await (await fetch(u)).text() } catch { return '' }
      }, url).catch(() => '')
      if (raw && raw.trim().length > 0) {
        await ctx.close()
        ctx = null
        return raw
      }
    }
    let html: string
    try {
      html = await page.content()
    } catch {
      // 点击"展开"可能实为链接触发整页导航: content() 在导航提交期间会抛错,
      // 退避后重试一次拿导航后的真实内容, 仍失败才向上抛
      await page.waitForTimeout(1500)
      html = await page.content()
    }
    // 兜底嗅探: 响应 Content-Type 未标 JSON 但 Chromium 以"<pre> 纯文本"形态渲染
    // (实测 aaawz API 返回 text/html 却载 lz-string/JSON 体, head 含 color-scheme 注入元素,
    // JSON 查看器尾随 <div class="json-formatter-container"> 装饰节点/尾部换行) ——
    // 直接提取 body 首个 <pre> 块内容(载荷无 '<' 标签判据, 真 SPA/HTML 页的 pre 块
    // 含代码标签或过短不命中), 形态不符原样返回, 零影响
    const preM = /<body[^>]*>\s*<pre[^>]*>([\s\S]+?)<\/pre>/i.exec(html)
    if (preM && preM[1].length > 40 && !preM[1].includes('<')) {
      return preM[1].trim()
    }
    // Chrome 导航错误页嗅探: goto 失败(TLS 阻断/连接拒绝/超时)时 Chrome 不抛错而是
    // 返回错误页 DOM(带"正常"title 绕过 looksBlocked, 解析器取出全空字段 —— 实测 aaawz
    // 封锁窗口 2855B 错误页被当内容吞掉) —— 识别后抛错, 让上层跨窗口重试感知传输失败
    const navErrCode = /ERR_[A-Z_]{3,}/.exec(html)?.[0]
    if (navErrCode || (html.length < 8000 && /This site can.?t be reached|无法访问此网站|网页无法正常运作/.test(html))) {
      throw new Error(`browser 导航失败(${navErrCode || 'NAV_ERROR'})`)
    }
    await ctx.close()
    ctx = null
    return html
  } finally {
    // 51-A: 显式 close ctx —— 任何路径(含抛错)都先关 ctx 释放 CDP session/页面资源, 再关 browser
    if (ctx) { try { await ctx.close() } catch { /* ignore */ } }
    await browser.close()
  }
}

/** 66: 批内指纹多样化(反反爬) —— 同一批 12 章并发请求若 UA+Accept-Language+Priority
 *  完全相同, 站点侧"同 IP 同 UA 同头组瞬时 N 请求"是清晰的批量采集指纹。本层在 UA 钉扎
 *  不变(cookie 会话一致性所需, 同会话 UA 跳变是更明显的爬虫特征)前提下, 给每个
 *  buildHeaders 调用注入 3 档次要指纹小幅度抖动:
 *  - Accept-Language: 3 档 zh-CN 权重微调(q 值在真实浏览器口径内属正常配置差异)
 *  - Priority(仅 Chromium 系): 3 档 u=0/u=1/u=2(真实 Chrome 文档导航 Priority 在
 *    `u=0, i`/`u=1, i`/`u=2, i` 间随机, 恒发 `u=0, i` 反成指纹)
 *  UA 不变(换 UA 会破坏 domainUa 钉扎语义); Accept-Language/Priority 抖动幅度小到不构成
 *  "非浏览器"特征, 但足以打散"N 请求完全同头组"的批量指纹。
 *  合并次序纪律保留: 仅在 cfg.headers 未显式配置 Accept-Language/Priority 时注入抖动
 *  (规则自定义头永远最优先, 不被覆盖)。 */
const FP_VARIANT_COUNT = 3
const FP_ACCEPT_LANGUAGE_VARIANTS: readonly string[] = [
  'zh-CN,zh;q=0.9,en;q=0.6',
  'zh-CN,zh;q=0.8,en;q=0.5',
  'zh-CN,zh;q=0.9,en;q=0.7',
]
const FP_PRIORITY_VARIANTS: readonly string[] = ['u=0, i', 'u=1, i', 'u=2, i']

/** 66: 选取本次请求的指纹变体索引(0..FP_VARIANT_COUNT-1)。
 *  Math.random per buildHeaders call —— 同一 fetchPage 的多个 buildHeaders 调用
 *  (重定向逐跳/重试)各得独立变体, 多跳间变体可能不同; 这无伤大雅(逐跳指纹本就可
 *  视作独立请求, 真实浏览器逐跳 Accept-Language 也会因用户切换 tab 而变), 收益是
 *  天然打散批量请求的同头组指纹。 */
function pickFingerprintVariant(): number {
  return Math.floor(Math.random() * FP_VARIANT_COUNT)
}

/** 头组构造(HTTP 内容链专用; ff-b 增强①: opts.fingerprint=true 时注入完整浏览器指纹头组)
 *  - 指纹纪律: 仅 fetchHttp(逐跳)/fetchViaCurl 传入 fingerprint —— 裸 Playwright 链
 *    (renderWithBrowser)与 fetchBinary 刻意不传: 真浏览器自发自洽的原生 sec-ch-ua/Sec-Fetch-*,
 *    再注入同名头会产生重复/冲突(双值头反而可疑); 资源请求的 Sec-Fetch-Dest 语义也不同
 *  - refererChain(ff-b 增强②): cfg.refererChain && cfg.refererUrl 时 Referer 用运行时注入的
 *    来源页 URL(目录页→书籍页→章节页同链路), 未注入回退站点 origin(零回归)
 *  - 27-A: opts.referer 显式覆盖, 用于 fetchHttp 逐跳重定向时把【前一跳完整 URL】作下一跳 Referer
 *    (真实浏览器口径, 某些 WAF 校验 Referer 链; 原实现仅发 origin 是指纹矛盾)
 *  - 27-A: 移除默认 `Cache-Control: no-cache`(真实浏览器正常导航不发 no-cache, 仅 Ctrl+F5
 *    强刷发 max-age=0; 全请求带 no-cache 是非常规指纹). 重试注入 max-age=0 需上层传入, 本函数
 *    无重试计数, 不在此处注入
 *  - 27-A: Cookie 调用改 `cookieJar.get(url)` 传完整 URL(启用 path 过滤, 与 CookieJar 新
 *    实现配合); 原传 origin 仅能做域过滤
 *  - 合并次序: 基础头 → 指纹头组 → 66 指纹变体抖动 → cfg.headers(规则显式配置最优先, 可覆盖任意单项) */
/** POST 表单指纹头组自洽(双传输共用, native fetchHttp 与 curl fetchViaCurl 同口径):
 *  导航形态头(buildHeaders 默认 dest=document/mode=navigate/Upgrade-Insecure-Requests)
 *  叠加 POST 表单体 = WAF 可识别矛盾指纹。真实浏览器页内 fetch 提交表单为
 *  dest=empty/mode=cors/site=same-origin(无 Sec-Fetch-User), 不发
 *  Upgrade-Insecure-Requests, Priority 降为默认 fetch 档(u=4, i), 并带 Origin */
function applyPostFormHeaders(headers: Record<string, string>, url: string): void {
  headers['Sec-Fetch-Dest'] = 'empty'
  headers['Sec-Fetch-Mode'] = 'cors'
  headers['Sec-Fetch-Site'] = 'same-origin'
  headers['Origin'] = new URL(url).origin
  delete headers['Sec-Fetch-User']
  delete headers['Upgrade-Insecure-Requests']
  if (headers['Priority']) headers['Priority'] = 'u=4, i'
}

function buildHeaders(url: string, cfg: FetchConfig, ua: string, opts?: { fingerprint?: boolean; referer?: string }): Record<string, string> {
  let origin = ''
  try { origin = new URL(url).origin } catch { /* ignore */ }
  const headers: Record<string, string> = {
    'User-Agent': ua,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': acceptLanguageForUa(ua),
    // 61: 显式 Accept-Encoding —— undici/Bun 默认发 gzip,deflate,br 但不透明; 显式设置后
    // native 链与 curl 链指纹一致(curl 链在 fetchViaCurl 内发同样的值)。zstd 按运行时
    // 解压能力决定(Node 22+/Bun 发 zstd, 旧 Node 不发防乱码)。cfg.headers 可覆盖
    'Accept-Encoding': ACCEPT_ENCODING_NATIVE,
  }
  // 27-A: opts.referer 显式覆盖(用于重定向链); 优先级 chainReferer > opts.referer > origin
  const chainReferer = cfg.refererChain && cfg.refererUrl ? cfg.refererUrl : ''
  const explicitReferer = opts?.referer || ''
  const effReferer = chainReferer || explicitReferer
  if (opts?.fingerprint) {
    // 指纹头组按【实际选中 UA】+【生效 Referer】推导(Sec-Fetch-Site 语义依赖后者);
    // 先于 cfg.headers 合并 —— 规则显式配置的头永远最优先
    Object.assign(headers, fingerprintHeadersFor(ua, effReferer || origin, url))
    // 66: 批内指纹变体抖动 —— 仅在 cfg.headers 未显式覆盖时注入(规则自定义头永远最优先)。
    // Accept-Language 仅在 zh-CN 池默认口径下抖动(ja-JP/en-US 等非 zh-CN 派生值保留原口径,
    // 不强覆盖回 zh-CN 变体以免破坏 UA-locale 自洽); Priority 仅 Chromium 系注入(firefox/safari
    // 不发 Priority, fingerprintHeadersFor 也不设该头 → headers['Priority'] 缺失即跳过)
    const variantIdx = pickFingerprintVariant()
    if (!cfg.headers?.['Accept-Language']) {
      const al = acceptLanguageForUa(ua)
      if (al.startsWith('zh-CN')) {
        headers['Accept-Language'] = FP_ACCEPT_LANGUAGE_VARIANTS[variantIdx]
      }
    }
    if (!cfg.headers?.['Priority'] && headers['Priority']) {
      headers['Priority'] = FP_PRIORITY_VARIANTS[variantIdx]
    }
  }
  Object.assign(headers, cfg.headers)
  // bc: Referer 头按 strict-origin-when-cross-origin(Chrome 默认)策略裁剪 ——
  // 同源发完整 URL, 跨源发 origin-only, HTTPS→HTTP 降级不发。原实现 chainReferer/
  // explicitReferer 一律发完整 URL, 跨源请求暴露完整路径是真实浏览器不会出现的指纹矛盾。
  // 优先级: chainReferer(refererChain 注入的来源页) > explicitReferer(逐跳重定向前一跳 URL)
  // > origin(目标站自身 origin, 默认档); cfg.headers.Referer 已由上方 Object.assign 合并,
  // 此处仅当未显式配置时按策略注入(规则自定义 Referer 永远最优先, 不被裁剪)。
  if (!cfg.headers?.Referer && !cfg.headers?.referer) {
    const rawReferer = chainReferer || explicitReferer || (cfg.referer !== false ? origin : '')
    if (rawReferer) {
      const policyReferer = applyReferrerPolicy(rawReferer, url)
      if (policyReferer) headers.Referer = policyReferer
    }
  }
  // Cookie 合并去重: 同名键以罐中值(服务端最新 Set-Cookie)为准, 避免拼出 "a=1; a=9" 重复 Cookie 头
  const merged = new Map<string, string>()
  // 27-A: 传完整 url 给 cookieJar.get 启用 path 过滤(CookieJar 新实现按 path 前缀过滤);
  // cfg.cookies 在前, jar 在后 —— jar 中服务端最新 Set-Cookie 同名覆盖 cfg.cookies 配置值
  for (const src of [cfg.cookies, cookieJar.get(url, cfg.scope)]) {
    if (!src) continue
    for (const pair of src.split(';')) {
      const idx = pair.indexOf('=')
      if (idx > 0) merged.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim())
    }
  }
  if (merged.size) headers.Cookie = Array.from(merged.entries()).map(([k, v]) => `${k}=${v}`).join('; ')
  // bb: 头序轻微抖动(反反爬) —— 真实浏览器不同家族(Chrome/Firefox/Safari)与不同请求上下文
  // (顶层导航 / 子资源 / 重定向)下, Accept-Encoding 与 Accept-Language 的相对顺序并非固定:
  // Chrome 137+ 实测发 accept-encoding 在 accept-language 之前, Firefox 反之, Safari 又一形态。
  // 我们 50% 概率交换两者位置, 打散"N 请求字节级完全相同"的批量指纹, 同时不触碰 UA /
  // Referer / Cookie / Sec-Fetch-* / sec-ch-ua* 等语义敏感头位置(那些头在所有真实浏览器中
  // 都保持稳定顺序, 乱序反而是更明显的非浏览器指纹)。
  // 纪律: 仅在两者都存在且均未被 cfg.headers 显式锁定顺序时才抖动; 规则自定义头永远最优先
  if (Math.random() < 0.5 && headers['Accept-Language'] && headers['Accept-Encoding']
    && !cfg.headers?.['Accept-Language'] && !cfg.headers?.['Accept-Encoding']) {
    return reorderAcceptHeaders(headers)
  }
  return headers
}

/** bb: 交换 Accept-Language 与 Accept-Encoding 的相对顺序, 其他头位置不动。
 *  JS 对象字符串键按插入序遍历, 重建对象把两者中后一个插到前一个位置即可 */
function reorderAcceptHeaders(headers: Record<string, string>): Record<string, string> {
  const reordered: Record<string, string> = {}
  const al = headers['Accept-Language']
  const ae = headers['Accept-Encoding']
  for (const [k, v] of Object.entries(headers)) {
    if (k === 'Accept-Language') continue // 延后, 与 Accept-Encoding 一起按新序插入
    if (k === 'Accept-Encoding') {
      // 先插 Accept-Encoding(原 Accept-Language 的位置), 再补 Accept-Language
      reordered['Accept-Encoding'] = ae as string
      reordered['Accept-Language'] = al as string
    } else {
      reordered[k] = v
    }
  }
  return reordered
}

function originHost(url: string): string {
  try { return new URL(url).origin } catch { return '' }
}

// ---------- bc: Referrer policy 模拟 (strict-origin-when-cross-origin) ----------
/**
 * bc: Chrome 默认 Referrer policy = strict-origin-when-cross-origin 的精确模拟。
 * 原实现: chainReferer / explicitReferer / origin 三档一律发完整 URL(chainReferer/explicitReferer)
 * 或纯 origin(默认档), 但真实浏览器按 referrer policy 裁剪:
 *  - 同源(scheme+host+port 完全一致): 发完整 URL(含 path/query)
 *  - 跨源: 仅发 origin(scheme+host+port, 不含 path/query)——防止跨站泄漏用户浏览路径
 *  - HTTPS→HTTP 降级: 不发 Referer(浏览器安全策略, 防 HTTPS 站 Referer 泄漏到 HTTP 明文)
 * 原实现的指纹矛盾: 跨源请求发完整 URL(chainReferer=目录页完整 URL, 目标=章节页跨子域/跨域)
 * 是真实浏览器不会出现的行为(WAF 可据此判定非浏览器)。本函数按策略裁剪, 行为对齐 Chrome。
 * 注: 同源判定用 origin 严格相等(scheme+host+port), 与 secFetchSite 的 same-origin 口径一致;
 * 跨源但同注册域(如 a.example.com→b.example.com)按 strict-origin-when-cross-origin 仍只发 origin
 * (Chrome 该策略下不区分 same-site/cross-site, 跨源一律 origin-only)。
 * 解析失败/空输入: 返回 ''(安全侧倒, 不发比发错更安全)。
 */
function applyReferrerPolicy(refererUrl: string, targetUrl: string): string {
  if (!refererUrl) return ''
  let refUrl: URL
  let tgtUrl: URL
  try {
    refUrl = new URL(refererUrl)
    tgtUrl = new URL(targetUrl)
  } catch {
    return ''
  }
  // HTTPS → HTTP 降级: 不发 Referer(浏览器安全策略)
  if (refUrl.protocol === 'https:' && tgtUrl.protocol === 'http:') return ''
  // 同源(scheme + host + port 完全一致): 发完整 URL
  if (refUrl.origin === tgtUrl.origin) return refererUrl
  // 跨源: 仅发 origin(不含 path/query/fragment)
  return refUrl.origin
}

// ---------- ba: 反反爬 — 诱饵请求(decoy) ----------
// 章节采集是"逐章顺序轰同一 host"的强批量指纹: 请求路径高度集中在 /chapter/* /book/*/序号,
// 时序严格按章节顺序, WAF 行为画像(路径分布 + 时序熵)极易据此判定机器人。真实读者会先在
// 站点浏览(首页/关于/帮助/站点地图/robots)再读章节, 路径分布更分散。本层以低概率(5%)
// + 全局冷却(≥8s)在真实章节请求前 fire-and-forget 打一发诱饵请求到同 origin 的良性路径,
// 让请求路径分布与时序更接近真人浏览。
//
// 设计约束(避免反作用):
//  - 仅 HTTP/auto 引擎: fetchPageOnce 内 browser 早退之后才调用, scrapling 桥早退亦然;
//    真浏览器/scrapling 路径已自洽, 诱饵只会徒增负载
//  - fire-and-forget(不 await): 不阻塞真实请求; 走 fetchHttp 共享 cookie jar + UA + 指纹头组,
//    让诱饵与真实请求"同一身份"被 WAF 看到(分散的是路径, 不是身份)
//  - 全局冷却防密集风暴: 即便 800 章@5% 期望 40 发, 冷却把实际密度压到 ≤1 发/8s;
//    诱饵不经 hostGate(它是附加请求, 走 gate 会占真实请求的限速槽反而拖慢采集),
//    5% + 8s 冷却的稀疏度对源站礼貌性可接受(远低于真实章节请求密度)
//  - 失败静默吞: 诱饵本就为"被看到发出", 返回内容无意义; 任何网络/拦截错误都不影响真实请求
//  - 良性路径池: / / /about / /help / /sitemap.xml / /robots.txt —— 都是站点公开页,
//    不会触发登录/支付等副作用端点; 404 也无伤(真人也会点失效链接)
const DECOY_PROBABILITY = 0.05
const DECOY_MIN_INTERVAL_MS = 8000
const DECOY_PATHS = ['/', '/about', '/help', '/sitemap.xml', '/robots.txt'] as const
let lastDecoyAt = 0

/** 以低概率 + 全局冷却向同 origin 良性路径发一发诱饵请求(fire-and-forget)。见上方注释。 */
function maybeFireDecoy(url: string, cfg: FetchConfig, ua: string): void {
  if (Math.random() >= DECOY_PROBABILITY) return
  const now = Date.now()
  if (now - lastDecoyAt < DECOY_MIN_INTERVAL_MS) return
  let origin = ''
  try { origin = new URL(url).origin } catch { return }
  if (!origin) return
  lastDecoyAt = now
  const path = DECOY_PATHS[Math.floor(Math.random() * DECOY_PATHS.length)]
  const decoyUrl = origin + path
  // fire-and-forget: 不 await, 失败静默吞; fetchHttp 内部走 buildHeaders 共享 UA/Cookie/指纹
  void fetchHttp(decoyUrl, cfg, ua).then(
    () => {},
    () => {},
  )
}

// ---------- 出口代理池 (dd-a: proxy rotation, 反反爬核心) ----------
/**
 * 面向 ybswo.com 这类"换出口IP才能过 CF 盾"的站点: FetchConfig.proxyUrl 配置
 * 逗号分隔多条代理, 多条时随机轮换。支持矩阵(本机 Bun 1.3.14 + node v24 实测,
 * 探针与 scripts/verify-dd-a-proxy.ts 记录, 如实不虚报):
 *  - bun 运行时 fetch(scripts/e2e/seed 等 bun 脚本): RequestInit.proxy 支持
 *    http/https(实测生效); socks5 不支持(实测抛 UnsupportedProxyProtocol)
 *    —— 同一请求即时失败并自然落 curl 链, socks5 代理在 http 链的实际生效路径为 curl
 *  - node 运行时 fetch(undici): 【重要】next dev/prod 实测以 node 运行(ps: node …/next dev),
 *    undici fetch 对 RequestInit.proxy 是【静默忽略】(请求伪装直连, 最危险虚报形态) ——
 *    故 node 运行时配置了代理的尝试直接走 curl 链(fetchViaCurl -x, 全形态实测可用),
 *    绝不让代理静默失效; curl 不可用时该次代理尝试如实失败交由轮换/降级接管
 *  - 裸 Playwright(renderWithBrowserRaw): per-context proxy 全形态(bun/node 皆然;
 *    chromium 逐 context 覆盖的前提是 launch 带占位全局 proxy, 见该函数注释)
 *  - Obscura stealth 路径: 不支持代理 —— 单例浏览器页面池按域复用槽位, 若为
 *    per-context proxy 给 launch 挂占位全局 proxy, 无代理 context 会继承占位值
 *    导致直连全断(实测 ERR_PROXY_CONNECTION_FAILED); 故配置了代理的请求跳过
 *    Obscura 直接走裸 Playwright 专用 launch(renderWithBrowser 内分流)
 */
const MAX_PROXY_POOL = 10

/** 当前运行时 fetch 是否原生支持 RequestInit.proxy:
 *  bun 支持(http/https); node/undici 静默忽略(不得伪装直连) */
const PROXY_FETCH_SUPPORTED = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined'

/** 代理条目形态校验(27-A 增强): scheme 白名单(http/https/socks5(h)/socks4(a)) +
 *  URL 结构校验(hostname 非空 + port 范围 1-65535) + 单条 ≤500 字符.
 *  原实现仅正则校验, 端口 > 65535 / 主机名空 / 凭证非法都放过, 下游 bun fetch/curl
 *  抛错信息不透明. 现 new URL 结构校验后再放行 */
export function isValidProxySpec(s: string): boolean {
  if (!s || typeof s !== 'string' || s.length > 500) return false
  if (!/^(https?|socks5h?|socks4a?):\/\/[^\s,]+$/.test(s)) return false
  try {
    const u = new URL(s)
    if (!u.hostname) return false
    if (u.port && (+u.port > 65535 || +u.port < 1)) return false
    return true
  } catch {
    return false
  }
}

/** 代理池解析: 逗号分隔多条, 去空/去重/逐条校验, 上限 MAX_PROXY_POOL */
export function parseProxyPool(proxyUrl: string | undefined | null): string[] {
  if (!proxyUrl) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of proxyUrl.split(',')) {
    const s = raw.trim()
    if (!s || seen.has(s) || !isValidProxySpec(s) || out.length >= MAX_PROXY_POOL) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/** 回环豁免: 目标 host 为 localhost/*.localhost/127.0.0.0/8/::1/0.0.0.0 时跳过代理直连
 *  —— 否则本地 mock 服务/token 代理 tokenUrl(如 bqg713-proxy 127.0.0.1:3010)会被代理
 *  转发出不去。hostname 对 IPv6 含方括号需剥离 */
export function isLoopbackTarget(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '0.0.0.0' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
  } catch {
    return false
  }
}

/**
 * 代理选路(三链路单一收敛点, 返回本次请求使用的代理, ''=直连):
 * - 未配置 / 目标回环 → 直连
 * - 配置多条 → 27-A: 同 host 钉扎(sticky-per-host, 5min TTL)优先复用, 失败代理 60s 冷却,
 *   全部冷却时回退最久未用的(LRU). 多任务同站点粘性 = 单 IP 同会话语义, 反"轮换 IP+
 *   固定会话" bot 指纹
 * fetchHttp(bun fetch)/fetchViaCurl(curl)/renderWithBrowserRaw(per-context)一律经
 * 本函数取代理, 避免三处重复实现漂移
 */
const PROXY_STICKY_TTL_MS = 5 * 60 * 1000
const PROXY_COOLDOWN_MS = 60 * 1000
// 53-A: proxyHostPin 容量上限 —— 原实现无上限, 长跑场景数万 host 各留一条 pin
// (即使 TTL 过期也只在再次访问时惰性删除, 不再访问的 host 永久驻留) → 内存无界增长。
// 每条 {idx,at} 仅 ~32B, 2000 条 ≈ 64KB, 覆盖采集引擎实际活跃 host 数(几十~几百);
// 超限按 pin.at(最近钉扎时刻)升序淘汰最旧 20%, 与 domainUa LRU 同款做法
const PROXY_PIN_CAP = 2000
interface ProxyPin { idx: number; at: number }
const globalForProxy = globalThis as unknown as {
  __novelProxyPin_v1?: Map<string, ProxyPin>
  __novelProxyCooldown_v1?: Map<string, number>
  __novelProxyLastUsed_v1?: Map<string, number>
}
const proxyHostPin: Map<string, ProxyPin> = globalForProxy.__novelProxyPin_v1 || new Map()
globalForProxy.__novelProxyPin_v1 = proxyHostPin
const proxyCooldownUntil: Map<string, number> = globalForProxy.__novelProxyCooldown_v1 || new Map()
globalForProxy.__novelProxyCooldown_v1 = proxyCooldownUntil
const proxyLastUsedAt: Map<string, number> = globalForProxy.__novelProxyLastUsed_v1 || new Map()
globalForProxy.__novelProxyLastUsed_v1 = proxyLastUsedAt

/** 53-A: proxyHostPin LRU 有界化 —— 超限按 pin.at(钉扎时刻)升序淘汰最旧 20%,
 *  与 domainUaTrim 同款语义: 进行中活跃域的 pin.at 较新不会被淘汰, 陈旧 host 自然回收。
 *  同时顺带清扫已过期条目(TTL 5min), 减少惰性删除的延迟回收压力 */
function proxyHostPinTrim(): void {
  if (proxyHostPin.size <= PROXY_PIN_CAP) return
  const now = Date.now()
  // 先清过期条目(可能直接降到上限以下, 避免无谓排序)
  for (const [host, pin] of proxyHostPin) {
    if (now - pin.at >= PROXY_STICKY_TTL_MS) proxyHostPin.delete(host)
  }
  if (proxyHostPin.size <= PROXY_PIN_CAP) return
  // 仍超限: 按 at 升序淘汰最旧 20%
  const evict = Math.max(1, Math.floor(PROXY_PIN_CAP * 0.2))
  const sorted = Array.from(proxyHostPin.entries()).sort((a, b) => a[1].at - b[1].at)
  for (let i = 0; i < evict && i < sorted.length; i++) proxyHostPin.delete(sorted[i][0])
}

/** 代理使用结果反馈(27-A): 失败 → 60s 冷却; 成功 → 清冷却. 由 fetchHttpWithCurlFallback
 *  在代理 try/catch 路径调用, 让后续 pickProxyFor 跳过冷却中的代理 */
export function reportProxyOutcome(proxy: string, ok: boolean): void {
  if (!proxy) return
  if (ok) {
    proxyCooldownUntil.delete(proxy)
  } else {
    proxyCooldownUntil.set(proxy, Date.now() + PROXY_COOLDOWN_MS)
  }
}

/** 48-A: fetchBinary 在 node 运行时降级直连的 warn 标志(模块级, 全进程仅 warn 一次,
 *  原函数内局部变量每次调用重置 → 封面批量下载时 warn 逐本刷屏) */
let fetchBinaryProxyDropWarned = false

export function pickProxyFor(url: string, cfg: FetchConfig): string {
  const pool = parseProxyPool(cfg.proxyUrl)
  if (!pool.length || isLoopbackTarget(url)) return ''
  let host = ''
  try { host = new URL(url).hostname.toLowerCase() } catch { return pool[Math.floor(Math.random() * pool.length)] }
  const now = Date.now()
  // 1. 同 host 钉扎命中且未过期且不在冷却 → 复用
  const pin = proxyHostPin.get(host)
  if (pin) {
    if (now - pin.at >= PROXY_STICKY_TTL_MS) {
      // 48-A: 钉扎过期即主动删除, 防 proxyHostPin Map 无界增长(原实现过期条目永不回收,
      // 长跑场景数万 host 各留一条 stale pin → 内存泄漏). 删除后走下方正常选路+重新钉扎
      proxyHostPin.delete(host)
    } else {
      const pinnedProxy = pool[pin.idx]
      if (pinnedProxy) {
        const cu = proxyCooldownUntil.get(pinnedProxy)
        if (!cu || cu <= now) {
          proxyLastUsedAt.set(pinnedProxy, now)
          return pinnedProxy
        }
      }
    }
  }
  // 2. 过滤冷却中的代理
  const available = pool.filter((p) => {
    const cu = proxyCooldownUntil.get(p)
    return !cu || cu <= now
  })
  let chosen: string
  if (available.length > 0) {
    chosen = available[Math.floor(Math.random() * available.length)]
  } else {
    // 3. 全部冷却: 选冷却结束最早的(最久未用, 即将恢复)
    let bestProxy = pool[0]
    let bestUntil = Number.MAX_SAFE_INTEGER
    for (const p of pool) {
      const cu = proxyCooldownUntil.get(p) ?? 0
      if (cu < bestUntil) { bestUntil = cu; bestProxy = p }
    }
    chosen = bestProxy
  }
  // 钉扎: 同 host 后续请求复用同代理(5min TTL)
  if (proxyHostPin.size >= PROXY_PIN_CAP) proxyHostPinTrim()
  proxyHostPin.set(host, { idx: pool.indexOf(chosen), at: now })
  proxyLastUsedAt.set(chosen, now)
  return chosen
}

/** 日志用代理脱敏: 隐藏内联凭证(u:p@ → ***@) */
function redactProxy(proxy: string): string {
  return proxy.replace(/^(https?|socks5h?|socks4a?):\/\/[^@/]+@/i, '$1://***@')
}

/** Playwright per-context proxy 参数: 内联凭证拆出 username/password
 *  (Playwright 不接受 server 内嵌凭证), 无凭证原样返回 */
function playwrightProxyParts(proxy: string): { server: string; username?: string; password?: string } {
  try {
    const u = new URL(proxy)
    if (u.username || u.password) {
      const out: { server: string; username?: string; password?: string } = {
        server: `${u.protocol}//${u.host}`,
      }
      const un = decodeURIComponent(u.username)
      const pw = decodeURIComponent(u.password)
      if (un) out.username = un
      if (pw) out.password = pw
      return out
    }
  } catch { /* 已过 isValidProxySpec, 理论不达 */ }
  return { server: proxy }
}

// ---------- HTTP 引擎 ----------
/** 单链最大跳数: 与 undici/浏览器 redirect:follow 默认上限(20)对齐,
 * 超限抛错防重定向环; 逐跳 Set-Cookie 收集依赖自循环, 上限是防环保险丝 */
const MAX_REDIRECT_HOPS = 20

// ---------- Retry-After 头抢救 (ab-b: 429 限流冷却精确感知) ----------
/**
 * 场景(zz-b 遗留收编): 真 429 在 HTTP 引擎以抛错形态抵达 runner.gateFetch, 但抛错对象
 * 原先只保留 status/bodyHtml, Retry-After 头在抛错瞬间丢失 → 限流冷却一律走 30s 兜底。
 * 现把解析出的毫秒值挂到抛错对象新字段 retryAfterMs(既有 status/bodyHtml 行为零变化),
 * runner 抛错路径透传给 reportHostRateLimited —— 服务端给多少歇多久(上限/噪声底由
 * hostgate 侧钳制), 不再盲目硬等 30s。
 * 解析语义(RFC 7231 Retry-After 两种形态):
 *  - 整数秒: '2' → 2000('0' 如实返回 0, <1s 噪声底由 hostgate 兜底 30s);
 *  - HTTP 日期: Date.parse 兜底, 取"距现时刻"毫秒(已过期返回 0);
 *  - 缺失/空/垃圾 → undefined(调用方不挂字段, 上层走 30s 兜底)。
 * 导出供验证脚本直接单测解析语义(verify-ab-b-ratelimit)
 */
export function parseRetryAfterHeaderMs(raw: string | null | undefined): number | undefined {
  const s = (raw ?? '').trim()
  if (!s) return undefined
  if (/^\d+$/.test(s)) {
    const sec = parseInt(s, 10)
    return Number.isSafeInteger(sec) ? sec * 1000 : undefined
  }
  const t = Date.parse(s)
  if (!Number.isFinite(t)) return undefined
  return Math.max(0, t - Date.now())
}

/** 把 Retry-After 毫秒值挂到 HTTP 抛错对象(ab-b): 头缺失/解析失败时不挂字段
 *  (err.retryAfterMs 保持 undefined), 既有 err.status/err.bodyHtml 行为完全不变。
 *  res.headers 兼容 native fetch 与 gg 中继重组形态(均为 Headers 实例) */
function attachRetryAfterMs(err: any, headers: { get(name: string): string | null }): void {
  const ms = parseRetryAfterHeaderMs(headers?.get ? headers.get('retry-after') : null)
  if (ms !== undefined) err.retryAfterMs = ms
}

async function fetchHttp(url: string, cfg: FetchConfig, ua: string, proxy = '', transport: 'native' | 'relay' = 'native'): Promise<string> {
  // 超时防御: 规则配置里 timeout 可能是 0/null/负数, setTimeout(fn, 0) 会立即中止请求
  const timeoutMs = cfg.timeout && cfg.timeout > 0 ? cfg.timeout : 20000
  const controller = new AbortController()
  // ee-d: 本计时器是"超时型 AbortError"的唯一来源(stop 不中止在途——TaskRuntime.abortControllers
  // 字段已在 5-A 移除, stop 仅靠状态标志让旧循环自行退出, 不打断在途请求), 打标后 runner/gateFetch
  // 可区分"源站超时"与"停止/换代在途中止", 前者计失败嗂 hostGate, 后者才享 x-a 豁免
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
  // 出口代理(dd-a): ''=直连; bun fetch 原生 RequestInit.proxy 仅支持 http/https,
  // socks5 条目在此链即时失败(UnsupportedProxyProtocol)后由 fetchHttpWithCurlFallback
  // 同代理重试 curl 链(-x 全形态), 支持矩阵见代理池段注释
  try {
    // redirect:'manual' 自循环逐跳收集(y-a增强重放, 补 x-a 遗留②): 原先 redirect:'follow'
    // 只能拿到【最终响应】的 Set-Cookie —— 多跳重定向中, 经 301/302 中间跳种会话 Cookie
    // 的站(首访种 Cookie 再跳真实页)中间跳 Cookie 全部丢失, 同站 http→https 升级链路
    // https 侧永远拿不到会话 Cookie(x-a 修复只解决了"归属域", 没解决"只收最终一跳")。
    // 改为逐跳: 每跳 Set-Cookie 归属到【该跳实际 URL】的域键(与 curl 路径按轮归属同语义),
    // 后续跳经 buildHeaders 带上前面跳种下的 Cookie —— 等价于真实浏览器跟随重定向的
    // Cookie 行为。相对 Location 解析; 20 跳上限; 跨 scheme 降级(https→http)拒绝,
    // http→https 升级放行(国内站 301 升级 https 常态, 不能因安全策略拒采)。
    // 注: Bun fetch redirect:'manual' 实测(1.3.14)返回真实 3xx 响应, 状态行/Location/
    // getSetCookie 全可读, 无 opaque-redirect 屏蔽(见 scripts/archive/probe-bun-manual-redirect.ts)
    let hopUrl = url
    // 27-A: 逐跳 Referer 跟踪 —— 跟随重定向时把【前一跳完整 URL】作下一跳 Referer(真实浏览器口径)
    let prevHopUrl = ''
    for (let hop = 0; ; hop++) {
      if (hop > MAX_REDIRECT_HOPS) {
        throw new Error(`HTTP 重定向超过 ${MAX_REDIRECT_HOPS} 跳上限(疑似重定向环)`)
      }
      // ff-b①: HTTP 内容链逐跳注入完整指纹头组(与 UA 自洽的 sec-ch-ua*/Sec-Fetch-*)
      // 27-A: 第二跳起把 prevHopUrl 作显式 Referer(Sec-Fetch-Site 据此推导为 same-origin/
      // same-site/cross-site, 真实浏览器在重定向链中发送前一跳完整 URL 作 Referer)
      const headers = buildHeaders(hopUrl, cfg, ua, { fingerprint: true, ...(prevHopUrl ? { referer: prevHopUrl } : {}) })
      // 出口代理逐跳同代理(会话连贯性/出口固定); 交叉类型携带非标准 proxy 字段
      // (Bun 运行时扩展生效, 不依赖 bun-types 全局声明)
      const init: RequestInit & { proxy?: string } = { headers, redirect: 'manual', signal: controller.signal }
      if (proxy) init.proxy = proxy
      // POST multipart 表单搜索(aaawz api-search 实测形态): SearchRule.method='POST'
      // 时 runner 注入 httpMethod/httpForm —— FormData 自带 multipart boundary,
      // buildHeaders 不预设 Content-Type(避免与 FormData 自生成的 boundary 头冲突)。
      // 逐跳重建 body: 3xx 重定向跟随时空 init.method 落回 GET(curl -L 同语义)
      if (cfg.httpMethod === 'POST' && cfg.httpForm && Object.keys(cfg.httpForm).length > 0) {
        const fd = new FormData()
        for (const [k, v] of Object.entries(cfg.httpForm)) fd.append(k, String(v))
        init.method = 'POST'
        init.body = fd
        applyPostFormHeaders(headers, hopUrl)
      }
      // gg 中继桥: transport='relay' 时逐跳经 bun 中继服务发起(响应重组为 Response 形态,
      // status/location/getSetCookie/arrayBuffer 全保持 —— 逐跳重定向/Cookie 收集/超时/
      // 指纹头组语义全部复用本循环, 与 native 传输唯一差异在底层传输介质)
      const res = transport === 'relay'
        ? await relayHop(hopUrl, headers, proxy, controller.signal, timeoutMs)
        : await fetch(hopUrl, init)
      if (cfg.autoCookie !== false) {
        const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
        // 每跳 Cookie 记到该跳 URL 的 origin 名下: 跨域重定向不串味, 同站跳转按域聚合
        cookieJar.store(originHost(hopUrl), setCookies, cfg.scope)
      }
      const location = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && location) {
        // rr-c3 卫生: manual 重定向链上 3xx 响应体从不读取, 显式 cancel 立即释放连接
        // (不消费的 body 由 GC 延迟回收, 重定向密集站滞后占用连接池; 可选链短路安全,
        //  relay 重组形态无 body 字段时为 no-op; catch 兜底防空 rejection)
        try { void res.body?.cancel().catch(() => {}) } catch { /* ignore */ }
        let next: URL
        try {
          next = new URL(location, hopUrl) // 相对 Location(./x、/x、//host)按当前跳解析
        } catch {
          // 非法 Location: 视作最终响应走 !res.ok 抛错语义(带 status+bodyHtml)
          // ee-d: 错误体同样走 charset 感知解码(GBK 站挑战壳若按 utf8 读成 FFFD, looksBlocked/isJsChallenge 全部漏判)
          const bodyHtml = await res.arrayBuffer().then((b) => decodeBuffer(b, res.headers.get('content-type') ?? undefined)).catch(() => '')
          const err: any = new Error(`HTTP ${res.status}(Location 非法)`)
          err.status = res.status
          err.bodyHtml = bodyHtml
          attachRetryAfterMs(err, res.headers) // ab-b: 有 res 在手, 错误形态统一抢救 Retry-After
          throw err
        }
        if (next.protocol !== new URL(hopUrl).protocol) {
          // 跨 scheme: 仅放行 http→https 升级; 降级(https→http)与其余一律拒绝,
          // 防止降级明文跳转把会话 Cookie 带到不安全上下文
          const upgrade = new URL(hopUrl).protocol === 'http:' && next.protocol === 'https:'
          if (!upgrade) {
            const err: any = new Error(`HTTP ${res.status} 重定向跨 scheme 被拒绝(${new URL(hopUrl).protocol}→${next.protocol})`)
            err.status = res.status
            attachRetryAfterMs(err, res.headers) // ab-b: 同上(3xx 错误形态, 头在才挂)
            throw err
          }
        }
        // 27-A: 跟随重定向时把当前 hopUrl(跳前 URL)作下一跳 Referer(真实浏览器口径).
        // 先记下跳前 URL, 再覆盖 hopUrl 为下一跳 URL —— 下一轮 buildHeaders 用 prevHopUrl 作 Referer
        prevHopUrl = hopUrl
        hopUrl = next.toString()
        continue
      }
      if (!res.ok) {
        // 读出错误响应体供挑战识别(isJsChallenge/CF壳), 挂在 error.bodyHtml 上
        // ee-d: 与成功路径同走 decodeBuffer(charset 三级探测), 否则 GBK 站 403 壳页乱码化后挑战识别失效
        const bodyHtml = await res.arrayBuffer().then((b) => decodeBuffer(b, res.headers.get('content-type') ?? undefined)).catch(() => '')
        const err: any = new Error(`HTTP ${res.status}`)
        err.status = res.status
        err.bodyHtml = bodyHtml
        // ab-b(429 主通道): 真 429 以抛错形态抵达 runner.gateFetch —— 此处是 Retry-After
        // 头唯一能被抢救的位置(zz-b 遗留: 原先头信息在此丢失, 限流冷却一律 30s 兜底)
        attachRetryAfterMs(err, res.headers)
        throw err
      }
      const buf = await res.arrayBuffer()
      const html = decodeBuffer(buf, res.headers.get("content-type") ?? undefined)
      // 反反爬升级(2025): 200 但响应头标挑战(CF Bot Management cf-mitigated / Akamai _abck /
      // DataDome / PerimeterX) —— looksBlocked 体层检测漏判时, 头层兜底: 抛 status=403 +
      // bodyHtml 走既有 Cookie 重试/UA 换家族/浏览器升级链路
      if (isChallengeByHeaders(res.status, res.headers)) {
        const err: any = new Error(`HTTP 200 但响应头标挑战(${res.headers.get('cf-mitigated') || 'anti-bot cookie'})`)
        err.status = 403
        err.bodyHtml = html
        attachRetryAfterMs(err, res.headers)
        throw err
      }
      return html
    }
  } catch (e: any) {
    // ee-d: fetch 超时(本计时器 abort)打标 isFetchTimeout —— 上层据此分类为源站超时
    // (计 errors+写日志+嗂 hostGate 连败), 不再被 x-a 停止豁免分支静默吞掉
    if ((e?.name === 'AbortError' || e?.code === 'ABORT_ERR') && timedOut) e.isFetchTimeout = true
    throw e
  } finally {
    clearTimeout(timer)
  }
}

// ---------- curl 子进程传输(反 TLS 指纹封锁) ----------
/**
 * 场景: 部分站点的 WAF/CDN(uukanshu.cc 实测)按 TLS 指纹(JA3)封锁常见 HTTP 客户端 ——
 * Bun/Node fetch(BoringSSL 栈)必被 403, 而系统 curl(OpenSSL 栈)可直连。
 * 故在 HTTP 引擎内提供第二级传输: curl 子进程。
 * - argv 数组式 spawn(不经 shell, 无注入面), 仅支持 http/https
 * - 复用 CookieJar(autoCookie)与 buildHeaders(UA轮换/Referer)
 * - 响应头落临时文件(-D), body 走 stdout(二进制安全), 10MB 上限防内存炸
 */
let curlAvailable: boolean | null = null
let curlCheckedAt = 0
const CURL_PROBE_RETRY_MS = 60_000

/** Buffer(视图) -> 独立 ArrayBuffer(拷贝, 防共享池越界) */
function toArrayBufferView(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

async function checkCurl(): Promise<boolean> {
  if (curlAvailable === true) return true
  if (curlAvailable === false && Date.now() - curlCheckedAt < CURL_PROBE_RETRY_MS) return false
  try {
    const { spawn } = await import('node:child_process')
    curlAvailable = await new Promise<boolean>((resolve) => {
      const child = spawn('curl', ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] })
      const t = setTimeout(() => {
        try { child.kill() } catch { /* ignore */ }
        resolve(false)
      }, 5000)
      child.on('error', () => { clearTimeout(t); resolve(false) })
      child.on('close', (code) => { clearTimeout(t); resolve(code === 0) })
    })
  } catch {
    curlAvailable = false
  }
  curlCheckedAt = Date.now()
  return curlAvailable
}

/** curl 子进程传输(内部实现, 导出仅供诊断/冒烟脚本直接复用)
 *  proxy(dd-a): 非空时以 -x 透传(http/https/socks5(h)/socks4(a) 全形态, 内联凭证
 *  http://u:p@host:port 原生支持; 值清洗控制字符防 curl 参数注入) */
export async function fetchViaCurl(url: string, cfg: FetchConfig, ua: string, proxy = ''): Promise<string> {
  if (!/^https?:\/\//i.test(url)) throw new Error('curl 传输仅支持 http/https URL')
  if (!(await checkCurl())) throw new Error('curl 子进程不可用')
  // ff-b①: curl 子进程同为 HTTP 内容链, 指纹头组与 bun fetch 链同口径(双传输一致指纹, 防降级后头组消失露馅)
  const headers = buildHeaders(url, cfg, ua, { fingerprint: true })
  const timeoutMs = cfg.timeout && cfg.timeout > 0 ? cfg.timeout : 20000
  const [{ tmpdir }, { join }, { randomUUID }] = await Promise.all([
    import('node:os'), import('node:path'), import('node:crypto'),
  ])
  const headerFile = join(tmpdir(), `novel-curl-${randomUUID()}.hdr`)
  const args: string[] = [
    '-sS', '-L',
    // 27-A: 与引擎 MAX_REDIRECT_HOPS(20)对齐(原 5 跳后被静默截断, 与 native 链行为不一致)
    '--max-redirs', '20',
    // --compressed: 让 curl 自动解压响应(支持 gzip/deflate/br, 视 curl 编译选项可能含 zstd)
    '--compressed',
    // 27-A: 显式 Accept-Encoding(原 `--compressed` 让 curl 自定, 现代 curl 默认 gzip/deflate/br
    // 但缺 zstd; Chrome 124+ 发 `gzip, deflate, br, zstd`, 缺 zstd 即指纹). 与 --compressed 同用:
    // curl 按显式头发送, 按其支持的算法自动解压(zstd 解压依赖 curl 编译时是否带 zstd 库;
    // 服务器响应 zstd 而 curl 不支持时, curl 透传压缩字节, decodeBuffer 会乱码 — 此为罕见
    // 边界, 生产 CDN 大多优先 gzip/br, 实测无碍; 若担心可去掉 zstd 段)
    '-H', 'Accept-Encoding: gzip, deflate, br, zstd',
    '--max-time', String(Math.max(2, Math.ceil(timeoutMs / 1000))),
    '-D', headerFile, '-o', '-',
  ]
  for (const [k, v] of Object.entries(headers)) {
    // 控制字符清洗: 防 header 值/键换行注入额外 curl 指令(argv 传输仍单参数, 但 curl 自身按行解析);
    // 键同样要洗(键来自 cfg.headers 用户配置), 且去冒号防 curl 把键值对解析错位
    const key = String(k).replace(/[\r\n\0:]+/g, '').trim()
    const clean = String(v).replace(/[\r\n\0]+/g, ' ').trim()
    if (key && clean) args.push('-H', `${key}: ${clean}`)
  }
  if (proxy) {
    // 出口代理: -x 全形态; 控制字符清洗与头注入同口径(curl 按行解析参数值)
    args.push('-x', proxy.replace(/[\r\n\0]+/g, ''))
  }
  // POST multipart 表单(aaawz api-search): -F 隐含 POST + multipart/form-data,
  // 与 native 链 FormData 同义传输; 值无需预处理(curl 以 argv 传输, 边界自动生成)
  const isPostForm = cfg.httpMethod === 'POST' && cfg.httpForm && Object.keys(cfg.httpForm).length > 0
  if (isPostForm) applyPostFormHeaders(headers, url)
  if (cfg.httpMethod === 'POST' && cfg.httpForm && Object.keys(cfg.httpForm).length > 0) {
    for (const [k, v] of Object.entries(cfg.httpForm)) {
      const key = String(k).replace(/[\r\n\0]+/g, '').trim()
      if (key) args.push('-F', `${key}=${String(v)}`)
    }
  }
  args.push('--', url)
  const { spawn } = await import('node:child_process')
  const { readFile, unlink } = await import('node:fs/promises')

  return await new Promise<string>((resolve, reject) => {
    const child = spawn('curl', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let total = 0
    const MAX_HTML_BYTES = 10 * 1024 * 1024
    let stderr = ''
    let settled = false
    // 溢出标记: 原实现超限 SIGKILL 后 close 处理器仍会把已收到的部分 body 当成功内容 resolve,
    // 截断 HTML 会被上层解析成半截正文/目录入库 —— 必须改为 reject
    let overflow = false
    const killTimer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
    }, timeoutMs + 5000)
    child.stdout.on('data', (c: Buffer) => {
      if (overflow) return
      total += c.length
      if (total > MAX_HTML_BYTES) {
        overflow = true
        chunks.length = 0 // 立即释放已收数据, 不留大块缓冲到 close
        try { child.kill('SIGKILL') } catch { /* ignore */ }
        return
      }
      chunks.push(c)
    })
    child.stderr.on('data', (c: Buffer) => {
      if (stderr.length < 600) stderr += c.toString()
    })
    child.on('error', (e) => {
      if (settled) return
      settled = true
      clearTimeout(killTimer)
      // 修复: error 路径(spawn 后期失败/进程无法被 kill)原先不删临时头文件, 造成 tmp 泄漏
      try { void unlink(headerFile).catch(() => {}) } catch { /* ignore */ }
      reject(e)
    })
    child.on('close', () => {
      if (settled) return
      settled = true
      clearTimeout(killTimer)
      ;(async () => {
        let headerRaw = ''
        try {
          headerRaw = await readFile(headerFile, 'utf8')
        } catch { /* 无头文件: curl 提前失败 */ }
        try { await unlink(headerFile) } catch { /* ignore */ }
        const body = Buffer.concat(chunks)
        // 修复: 10MB 上限溢出后(SIGKILL)原先仍会走到 resolve 返回截断内容
        if (overflow) {
          reject(new Error(`curl 响应体超过 ${Math.round(MAX_HTML_BYTES / 1024 / 1024)}MB 上限, 已中止`))
          return
        }
        if (!headerRaw) {
          reject(new Error(`curl 无响应${stderr ? `: ${stderr.slice(0, 160)}` : ''}`))
          return
        }
        // 头文件可能含多轮重定向响应: 按状态行切分逐轮解析 ——
        // 1) 最终状态码/Content-Type 取最后一轮; 2) 每轮 Set-Cookie 归属到该轮实际 URL 的域
        // (经 Location 链逐轮解析)。原先所有轮次的 Cookie 全记在初始 URL 域键下,
        // 跨域/http→https 重定向时会把 B 域 Cookie 发给 A 域(串味+跨站泄漏)
        // ab-b: retryAfter 随轮解析(最终响应轮的 Retry-After 头, 供 429 抛错对象抢救, 同 fetchHttp 口径)
        type CurlRound = { status: number; location: string; contentType: string; setCookies: string[]; retryAfter: string; server: string; cfMitigated: string; pxCaptcha: string }
        const rounds: CurlRound[] = []
        let cur: CurlRound | null = null
        for (const line of headerRaw.split(/\r?\n/)) {
          const sm = line.match(/^HTTP\/[\d.]+\s+(\d{3})/i)
          if (sm) { cur = { status: parseInt(sm[1], 10), location: '', contentType: '', setCookies: [], retryAfter: '', server: '', cfMitigated: '', pxCaptcha: '' }; rounds.push(cur); continue }
          if (!cur) continue
          const idx = line.indexOf(':')
          if (idx <= 0) continue
          const key = line.slice(0, idx).trim().toLowerCase()
          const val = line.slice(idx + 1).trim()
          if (key === 'content-type') cur.contentType = val
          else if (key === 'set-cookie') cur.setCookies.push(val)
          else if (key === 'location') cur.location = val
          else if (key === 'retry-after') cur.retryAfter = val // ab-b
          // 反反爬升级(2025): 捕获挑战头供 isChallengeByHeaders 判定
          else if (key === 'server') cur.server = val
          else if (key === 'cf-mitigated') cur.cfMitigated = val
          else if (key === 'x-px-captcha') cur.pxCaptcha = val
        }
        let roundUrl = url
        let status = 0
        let contentType = ''
        let retryAfter = '' // ab-b: 最终响应轮的 Retry-After 原始值
        let finalRound: CurlRound | null = null
        for (const r of rounds) {
          if (cfg.autoCookie !== false && r.setCookies.length) {
            cookieJar.store(originHost(roundUrl), r.setCookies, cfg.scope)
          }
          status = r.status
          contentType = r.contentType
          retryAfter = r.retryAfter
          finalRound = r
          if (r.status >= 300 && r.status < 400 && r.location) {
            try { roundUrl = new URL(r.location, roundUrl).toString() } catch { /* 非法 Location: 域键保持不变 */ }
          }
        }
        if (status >= 400) {
          const err: any = new Error(`HTTP ${status}(curl)`)
          err.status = status
          err.bodyHtml = decodeBuffer(toArrayBufferView(body), contentType)
          // ab-b: curl 错误形态同样抢救 Retry-After(缺省/非法不挂字段 → 上层 30s 兜底)
          const ram = parseRetryAfterHeaderMs(retryAfter)
          if (ram !== undefined) err.retryAfterMs = ram
          reject(err)
          return
        }
        if (!body.length) {
          reject(new Error(`curl 响应体为空${stderr ? `: ${stderr.slice(0, 160)}` : ''}`))
          return
        }
        const htmlOut = decodeBuffer(toArrayBufferView(body), contentType)
        // 反反爬升级(2025): 200 但响应头标挑战 —— curl 链同样兜底检测
        if (finalRound && isChallengeByHeaders(finalRound.status, {
          'cf-mitigated': finalRound.cfMitigated,
          'server': finalRound.server,
          'set-cookie': finalRound.setCookies.join(', '),
          'x-px-captcha': finalRound.pxCaptcha,
        })) {
          const err: any = new Error(`HTTP 200(curl) 但响应头标挑战(${finalRound.cfMitigated || finalRound.server || 'anti-bot cookie'})`)
          err.status = 403
          err.bodyHtml = htmlOut
          const ram = parseRetryAfterHeaderMs(retryAfter)
          if (ram !== undefined) err.retryAfterMs = ram
          reject(err)
          return
        }
        resolve(htmlOut)
      })().catch(reject)
    })
  })
}

// ---------- bun 中继桥 (gg: node 运行时+代理的 TLS 指纹出路) ----------
/**
 * 场景(gg-b wanben 实录): node 运行时(next dev)下 RequestInit.proxy 被全局 fetch(undici)
 * 静默忽略, 引擎因此直入 curl 链(fetchHttpWithCurlSingle node+proxy 分支), 而 curl 的
 * OpenSSL TLS 指纹被部分 WAF 按 JA3 拦截(同一代理同一 URL: bun 直抓 200 / 引擎 curl 链
 * 403 交替实录), 代理链在 dev 服务里全灭。
 * 中继桥: 独立 bun mini-service(127.0.0.1:3011, Bun 运行时 RequestInit.proxy 原生支持)
 * 代为发起请求, 引擎侧把响应重组为 Response 形态嵌入 fetchHttp 逐跳循环 → node+代理
 * 场景获得 bun 级 TLS 指纹, 逐跳重定向/Cookie/超时/指纹头组语义零改动。
 * 可用性: /health 探测结果缓存 RELAY_PROBE_RETRY_MS; 中继不在/中继层失败 → 原 curl 链
 * 兜底(零回归); 目标侧响应(含 403/5xx)如实上抛不双发。
 * socks5 形态: bun RequestInit.proxy 不支持 → 中继报 relayError → 落 curl(-x 全形态),
 * 与 native 链"socks5 即时失败后 curl 重试"同契约。
 */
/** 中继层错误(区别于目标侧 HTTP 错误): 仅此类错误触发 curl 兜底, 防失败请求双发 */
class RelayTransportError extends Error {
  constructor(message: string) { super(message); this.name = 'RelayTransportError' }
}

const RELAY_URL = process.env.FETCH_RELAY_URL || 'http://127.0.0.1:3011'
const RELAY_PROBE_RETRY_MS = 60_000
let relayAvailable: boolean | null = null
let relayCheckedAt = 0

/** 中继可用性探测(/health), 结果按 RELAY_PROBE_RETRY_MS 缓存; 失败短超时快返 */
async function checkRelay(): Promise<boolean> {
  if (relayAvailable === true) return true
  if (relayAvailable === false && Date.now() - relayCheckedAt < RELAY_PROBE_RETRY_MS) return false
  try {
    const res = await fetch(`${RELAY_URL}/health`, { signal: AbortSignal.timeout(1500) })
    relayAvailable = res.ok
  } catch {
    relayAvailable = false
  }
  relayCheckedAt = Date.now()
  return relayAvailable
}

/** 中继响应重组形态: fetchHttp 逐跳循环消费的最小 Response 面。
 *  body 为可选(rr-c3 卫生: native Response 携带真实流, 中继重组形态无 body 字段 ——
 *  3xx/!ok 分支的 res.body?.cancel() 对中继形态为 no-op, 可选链短路安全) */
interface RelayResponseLike {
  status: number
  ok: boolean
  headers: Headers
  arrayBuffer(): Promise<ArrayBuffer>
  readonly body?: { cancel(): Promise<void> } | null
}

/** 单跳经中继发起: 返回所有目标侧响应(含 3xx/4xx/5xx, 忠实转发不拦截);
 *  仅中继服务自身不可达/内部错误/代理协议不支持时抛 RelayTransportError。
 *  clientSignal 透传 fetchHttp 的超时控制器(AbortError 原样上抛, 超时分类语义不变);
 *  中继侧超时给 clientTimeoutMs+3000 冗余(客户端先超时, 口径一致) */
async function relayHop(url: string, headers: Headers | Record<string, string>, proxy: string, clientSignal: AbortSignal, clientTimeoutMs: number): Promise<RelayResponseLike> {
  // buildHeaders 返回普通对象, 引擎逐跳处也可能是 Headers 实例 —— 两种形态都收
  const headerObj: Record<string, string> = {}
  if (headers && typeof (headers as Headers).forEach === 'function') {
    ;(headers as Headers).forEach((v, k) => { headerObj[k] = v })
  } else {
    for (const [k, v] of Object.entries(headers as Record<string, string>)) headerObj[k] = v
  }
  let res: Response
  try {
    res = await fetch(`${RELAY_URL}/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, headers: headerObj, proxy, timeoutMs: clientTimeoutMs + 3000 }),
      signal: clientSignal,
    })
  } catch (e: any) {
    if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') throw e
    throw new RelayTransportError(`中继不可达(${RELAY_URL}): ${String(e?.message || e).slice(0, 120)}`)
  }
  let payload: { status?: number; headers?: [string, string][]; setCookie?: string[]; bodyB64?: string; relayError?: string }
  try {
    payload = await res.json()
  } catch (e: any) {
    throw new RelayTransportError(`中继响应非 JSON(HTTP ${res.status}): ${String(e?.message || e).slice(0, 100)}`)
  }
  if (payload.relayError || typeof payload.status !== 'number' || typeof payload.bodyB64 !== 'string') {
    throw new RelayTransportError(`中继层失败: ${String(payload.relayError || '响应形态非法').slice(0, 160)}`)
  }
  const h = new Headers()
  for (const [k, v] of payload.headers || []) {
    if (k.toLowerCase() === 'set-cookie') continue // set-cookie 走专用通道保留多条
    try { h.append(k, v) } catch { /* 非法头键跳过(与引擎头键白名单同向) */ }
  }
  for (const c of payload.setCookie || []) {
    try { h.append('set-cookie', c) } catch { /* ignore */ }
  }
  const buf = Buffer.from(payload.bodyB64, 'base64')
  return {
    status: payload.status,
    ok: payload.status >= 200 && payload.status < 300,
    headers: h,
    arrayBuffer: async () => toArrayBufferView(buf),
  }
}

// ---------- scrapling 桥 (hh-c: 第三方抓取工具接入) ----------
/**
 * 场景: 引擎接入第三方抓取工具 Scrapling(Python 自适应抓取框架)。桥服务
 * mini-services/scrapling-bridge(127.0.0.1:3012, 与 bqg713-proxy:3010/fetch-relay:3011
 * 同 mini-service 范式)内以 Scrapling 三类 Fetcher 代发请求:
 *   - static:     curl_cffi TLS 指纹伪装(chrome impersonate)——与 curl 链的差异在
 *                 curl_cffi 会完整模拟浏览器 TLS 握手与头组, 对 JA3 指纹封锁是第三条出路
 *   - stealthy:   patchright 反检测浏览器 + solve_cloudflare(CF Turnstile/Interstitial
 *                 挑战自动求解)——Obscura 之外的第二个隐身浏览器面
 *   - playwright: 裸 Playwright chromium JS 渲染(与引擎裸 Playwright 链同源, 独立浏览器栈)
 * 分流点: fetchPageOnce 顶层(镜像组循环之内, 逐镜像 host 各走一次桥)——scrapling-* 模式
 * 把整次抓取交桥代发, 目标侧响应(含 4xx/5xx)如实透传不再双发; native 专有步骤
 * (token 预取/autoCookie/Cookie 挑战重试/清罐自愈/指数退避/浏览器升级链)跳过——
 * 隐身与反爬能力由桥内 Scrapling Fetcher 自身承担(可接受语义, 存档 worklog hh-c)。
 * 失败语义(照 fetch-relay 先例, 仅传输层错误降级): 桥进程不可达/桥内异常(ok:false)/
 * 响应形态非法 → 返回 null → 落入既有 native HTTP 链一次(warn 日志); 代理语义: 桥调用
 * 本身恒为回环直连(不注入代理), 规则配了 proxyUrl 且目标非回环时把代理经 body.proxy
 * 交桥内 Fetcher 走代理(pickProxyFor 复用 isLoopbackTarget 回环豁免)。
 * fetchMode 非法值: sanitize 白名单已拦截, scraplingModeOf 再兜底(运行时对象直改防线)
 * —— 两道防线后仍非 scrapling-* 一律 native 链, 缺省(未配置)零行为变化。
 */
const SCRAPLING_BRIDGE_URL = process.env.SCRAPLING_BRIDGE_URL || 'http://127.0.0.1:3012'
const SCRAPLING_MODES = ['static', 'stealthy', 'playwright'] as const
type ScraplingMode = (typeof SCRAPLING_MODES)[number]

/** fetchMode → 桥模式判定: 'scrapling-static|stealthy|playwright' → 对应模式;
 *  'native'/未配置/非法值 → null(native 链)。导出供测试脚本复用 */
export function scraplingModeOf(fetchMode: string | undefined | null): ScraplingMode | null {
  if (!fetchMode || !fetchMode.startsWith('scrapling-')) return null
  const mode = fetchMode.slice('scrapling-'.length)
  return (SCRAPLING_MODES as readonly string[]).includes(mode) ? (mode as ScraplingMode) : null
}

/**
 * mm-b 反反爬增强: 浏览器类桥模式的 hostGateLimit 自动钳制。
 * 桥服务对 stealthy/playwright 有全局 BoundedSemaphore(3)(server.py BROWSER_SEM,
 * 独立 launch 浏览器内存开销大): 引擎侧 hostGateLimit>3 时, 超出部分的请求并不能
 * 提升采集吞吐, 只会在桥内信号量排队 —— 而"在桥内排队"有两个真实代价:
 *  ① 白占 hostGate 槽位(同 host 的其他工作/并行任务被 starving);
 *  ② 引擎客户端护栏(AbortSignal timeout)在排队期间到点后, 请求被放弃但桥内浏览器
 *     会话继续跑完(孤儿工作), mm 重试还会再叠一次。
 * 故 gateFetch 准入时把 per-host limit 钳到 min(配置, SCRAPLING_BROWSER_CONCURRENCY):
 *  - stealthy/playwright → 钳制; 超出部分的请求改走 HostGate 等待(30s 上限),
 *    超时即 HostGateTimeout —— 系统既有设计面(bb-d: warn/不计失败/章节保持未采集,
 *    增量重试恢复), 不产生孤儿浏览器工作;
 *  - static(curl_cffi, 桥内无信号量)/native/未配置 → 原值透传(零回归);
 *  - 未配置 hostGateLimit(undefined)→ 原样(引擎缺省 3 恰等于钳制线, 无需干预)。
 * 行为注记: 大 timeout 的 stealthy 配置(桥内排队可在护栏内等到槽位)原先可能"晚到
 * 成功", 钳制后改为 30s HostGateTimeout + 增量重试 —— 与 hostGate 对超并发的一贯
 * 语义对齐; pili 生产配置(limit=2)不受影响。
 * 跨 host 共享: 桥信号量是进程级全局 3, 多 host 并行任务叠加时仍可能在桥内短暂排队
 * (per-host 闸无法表达全局上限), 该残余排队有界且无害, 不在本钳制职责内。
 */
export const SCRAPLING_BROWSER_CONCURRENCY = 3

export function effectiveHostGateLimit(cfg: Pick<FetchConfig, 'fetchMode' | 'hostGateLimit'>): number | undefined {
  const mode = scraplingModeOf(cfg.fetchMode)
  if (mode !== 'stealthy' && mode !== 'playwright') return cfg.hostGateLimit
  const limit = cfg.hostGateLimit
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return limit
  return Math.min(limit, SCRAPLING_BROWSER_CONCURRENCY)
}

interface ScraplingBridgeResult {
  status: number
  html: string
  finalUrl: string
}

/** 经 scrapling 桥抓取一次: 成功返回 {status,html,finalUrl}; 桥不可达/桥内失败返回 null
 *  (调用方降级 native 链, warn 已在此打)。目标侧响应(含 4xx/5xx)在 ok:true 信封内如实
 *  透传 —— 与中继桥契约同向: 仅传输层失败触发降级, 目标请求不双发 */
async function fetchViaScraplingBridge(url: string, cfg: FetchConfig, mode: ScraplingMode): Promise<ScraplingBridgeResult | null> {
  const bridge = (cfg.scraplingBridgeUrl || '').trim() || SCRAPLING_BRIDGE_URL
  // 目标侧代理: 规则配了 proxyUrl 且目标非回环 → 随机选一条交桥(桥内 Fetcher 走代理);
  // 桥调用本身是回环直连(node fetch 不带 proxy 选项, 与 isLoopbackTarget 豁免语义一致)
  const proxy = pickProxyFor(url, cfg)
  // 显式头组透传: 规则 headers 最优先 + cookies 收敛为 Cookie 头(桥内 static 模式可覆盖
  // 其 stealthy_headers 生成的同名头; stealthy/playwright 经 extra_headers 透传);
  // native 专有的指纹头组/token 预取头不在此组装(桥内 Fetcher 自生成自洽头组)
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(cfg.headers || {})) headers[k] = v
  if (cfg.cookies && !headers.Cookie) headers.Cookie = cfg.cookies
  // Referer 与 native buildHeaders 同语义(ii-c 修前补齐: refererChain/refererUrl 运行时注入
  // 的来源页在 scrapling 模式曾被静默丢失 —— 规则组合 fetchMode=scrapling-* × refererChain
  // 时目录页→书籍页→章节页 Referer 链断裂): 优先级镜像 buildHeaders = 链 Referer(refererUrl)
  // > origin 回退(cfg.referer !== false) > 规则显式 cfg.headers.Referer(与 native 一致被回退覆盖)
  {
    const chainReferer = cfg.refererChain && cfg.refererUrl ? cfg.refererUrl : ''
    let origin = ''
    try { origin = new URL(url).origin } catch { /* ignore */ }
    if (chainReferer) headers.Referer = chainReferer
    else if (cfg.referer !== false && origin) headers.Referer = origin
  }
  const timeoutMs = cfg.timeout && cfg.timeout > 0 ? cfg.timeout : 20000
  // mm 轮韧性增强: 桥内浏览器实例逐请求独立, 瞬态崩溃(TargetClosedError/Page crashed,
  // 多 chromium 并存内存挤压场景)或桥重启窗口, 一次即降级 native —— 对 CF 挑战站 native
  // 必然 403, 整条采集链当场断裂(生产实锤: pili 任务首页 crash→全任务 0 书)。此处仅对
  // "桥内失败"重试一次(间隔 800ms, 浏览器重启 typically <1s); 目标侧真实响应(payload.ok)
  // 永不重发, 与"不双发"契约一致
  for (let attempt = 1; attempt <= 2; attempt++) {
    const retryHint = attempt === 1 ? '重试一次' : '降级 native 链'
    try {
      const res = await fetch(`${bridge}/fetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, mode, headless: true, proxy: proxy || undefined, timeoutMs, headers }),
        // 客户端侧护栏只防桥进程僵死(桥自身对目标限时); 冗余 15s, 下限 45s(stealthy
        // 首启含浏览器冷启动 + solve_cloudflare 挑战求解耗时)
        signal: AbortSignal.timeout(Math.max(timeoutMs + 15_000, 45_000)),
      })
      if (!res.ok) {
        console.warn(`[fetcher] scrapling 桥响应形态非法(HTTP ${res.status}), ${retryHint}`)
        if (attempt === 1) {
          await new Promise((r) => setTimeout(r, 800))
          continue
        }
        return null
      }
      const payload = (await res.json()) as { ok?: boolean; status?: number; html?: string; finalUrl?: string; error?: string }
      if (!payload?.ok || typeof payload.status !== 'number' || typeof payload.html !== 'string') {
        console.warn(`[fetcher] scrapling 桥内失败(${String(payload?.error || '响应形态非法').slice(0, 140)}), ${retryHint}`)
        if (attempt === 1) {
          await new Promise((r) => setTimeout(r, 800))
          continue
        }
        return null
      }
      return { status: payload.status, html: payload.html, finalUrl: payload.finalUrl || url }
    } catch (e: any) {
      console.warn(`[fetcher] scrapling 桥不可达(${bridge}): ${String(e?.message || e).slice(0, 120)}, ${retryHint}`)
      if (attempt === 1) {
        await new Promise((r) => setTimeout(r, 800))
        continue
      }
      return null
    }
  }
  return null
}

/** 单代理(或直连)单次尝试: bun fetch 失败(网络错误/4xx/5xx)时自动落 curl 子进程。
 *  超时(AbortError)不落 curl: 同超时下 curl 也救不了, 白等。
 *  挑战壳(200+JS跳转)不在此处理, 由上层 Cookie 重试/浏览器升级链负责。
 *  代理尝试在 node 运行时直接走 curl(undici 静默忽略 proxy, 见 PROXY_FETCH_SUPPORTED) */
async function fetchHttpWithCurlSingle(url: string, cfg: FetchConfig, ua: string, proxy: string): Promise<string> {
  // relay 优先(cfg.relayTransport + 桥在位): bun 级 TLS 栈(BoringSSL)代发 —— 面向 node
  // 运行时 undici/OpenSSL 指纹被目标站限流层区别对待的站点(实测 aaawz: 同 URL 同头组,
  // node-undici 恒 {"error":"1"} 业务错误, bun 直抓 DATA); 仅中继层失败(RelayTransportError)
  // 降级 native 链, 目标侧真实响应(含 4xx/5xx)如实上抛(fetchHttp relay 路径内已重组);
  // 代理场景既有 relay 优先语义并入此分支(proxy 仍透传桥)。AbortError 不降级(超时分类不变)
  if (cfg.relayTransport && (await checkRelay())) {
    try {
      return await fetchHttp(url, cfg, ua, proxy, 'relay')
    } catch (e: any) {
      if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') throw e
      if (!(e instanceof RelayTransportError)) throw e
      console.warn('[fetcher] 中继桥失败, 落 native 链:', String(e?.message || e).slice(0, 140))
    }
  }
  if (proxy && !PROXY_FETCH_SUPPORTED) {
    // node 运行时 + 代理: 内置 fetch 不支持 proxy 选项(静默忽略→伪装直连)。
    // gg 中继桥优先(若 bun 中继服务在位): bun 级 TLS 指纹过 WAF(wanben GoEdge 实录
    // curl 指纹被拦); 中继不在/中继层失败 → curl 链兜底(既有行为, 零回归)。
    // 超时(AbortError)不落 curl(同超时 curl 也救不了, 白等); 目标侧响应如实上抛不双发。
    if (await checkRelay()) {
      try {
        return await fetchHttp(url, cfg, ua, proxy, 'relay')
      } catch (e: any) {
        if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') throw e
        if (!(e instanceof RelayTransportError)) throw e
        console.warn('[fetcher] 中继桥失败, 落 curl 链:', String(e?.message || e).slice(0, 140))
      }
    }
    return fetchViaCurl(url, cfg, ua, proxy)
  }
  try {
    return await fetchHttp(url, cfg, ua, proxy)
  } catch (e: any) {
    if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') throw e
    // noCurlFallback(可选开关): curl 兜底整链禁用, native 失败原样上抛 —— 面向 curl
    // 指纹被目标站业务层区别对待的站点(aaawz 实测: curl 传输恒返回 {"error":"1"} 业务
    // 错误体, HTTP 200 会被上层当"成功"喂入重试链, 每轮徒劳多一次请求且加深封锁)
    if (cfg.noCurlFallback) throw e
    try {
      return await fetchViaCurl(url, cfg, ua, proxy)
    } catch (curlErr: any) {
      console.warn('[fetcher] curl 传输未成:', String(curlErr?.message || curlErr).slice(0, 140))
      // 原错误是 HTTP 状态错误(带 status)时仍抛原错误保留 bodyHtml 语义;
      // 原错误是纯网络层失败(无 status, 如 TLS 指纹被 WAF 拒连)时改抛 curl 的错误 ——
      // 它带 status/bodyHtml, 上层 fetchPage 的 fallbackStatus/Cookie 挑战重试判定依赖这些字段,
      // 原先一律重抛原错误会让"curl 拿到 403+Set-Cookie"的挑战信号丢失, Cookie 重试链路失效
      if (e?.status) throw e
      throw curlErr || e
    }
  }
}

/** @internal 测试专用(gg 中继桥验证): 显式指定 transport 执行单次 HTTP 尝试 ——
 *  bun 运行时下 PROXY_FETCH_SUPPORTED 恒真, node+proxy 决策分支在 bun 探针里不可达,
 *  故以直通入口验证 relay 传输与 fetchHttp 逐跳语义的组合(循环回环端到端) */
export async function fetchHttpForTest(url: string, cfg: FetchConfig, ua: string, proxy: string, transport: 'native' | 'relay'): Promise<string> {
  return fetchHttp(url, cfg, ua, proxy, transport)
}

/**
 * HTTP 双传输封装 + 出口代理轮换(dd-a, 失败降级契约):
 * 配置了代理且目标非回环时, Fisher-Yates 洗牌后逐条尝试(每条 = bun fetch→curl 兜底
 * 单次尝试); 任一条成功即返回; 全部失败 → 降级直连重试一次(与 token 预取
 * "静默降级不硬断"同口径)。轮换/降级全程仅 warn 级日志, 不因代理失败中断采集;
 * 降级直连成功与否如实返回/抛出(错误保留 status/bodyHtml 供上层挑战链判定)。
 * token 预取(prefetchToken)/token 挑战求解(trySolveTokenChallenge)亦经本函数,
 * 代理/回环豁免语义自动贯穿; 目标回环或未配置代理时行为与原实现完全一致(零回归)
 */
export async function fetchHttpWithCurlFallback(url: string, cfg: FetchConfig, ua: string): Promise<string> {
  const pool = parseProxyPool(cfg.proxyUrl)
  if (!pool.length || isLoopbackTarget(url)) {
    return fetchHttpWithCurlSingle(url, cfg, ua, '')
  }
  // 27-A: 改用 pickProxyFor 选路(sticky-per-host + 失败冷却), 取代原 Fisher-Yates 洗牌
  // 轮换. 既保留"代理失败时换下一条"语义, 又获得"同 host 粘性 + 失败代理 60s 冷却"反爬增益.
  // 用 Set 记录已尝试代理避免重复; 全部尝试后降级直连
  const tried = new Set<string>()
  let lastErr: any = null
  for (let i = 0; i < pool.length; i++) {
    const proxy = pickProxyFor(url, cfg)
    if (!proxy || tried.has(proxy)) continue
    tried.add(proxy)
    try {
      const result = await fetchHttpWithCurlSingle(url, cfg, ua, proxy)
      reportProxyOutcome(proxy, true)
      return result
    } catch (e: any) {
      lastErr = e
      reportProxyOutcome(proxy, false)
      console.warn(`[fetcher] 代理请求失败, 轮换下一条(${redactProxy(proxy)}): ${String(e?.message || e).slice(0, 140)}`)
    }
  }
  console.warn(`[fetcher] 全部 ${pool.length} 条代理失败(末次: ${String(lastErr?.message || lastErr).slice(0, 120)}), 降级直连重试: ${url.slice(0, 200)}`)
  return fetchHttpWithCurlSingle(url, cfg, ua, '')
}

// ---------- 通用 token 预取钩子(bb-d) ----------
/** 场景: 部分站点(bqg713 系 content 段等)的接口/页面需要先从另一端点取得动态 token
 *  才能放行(缺失/非法值一律 403)。这里提供【通用预取型】token 能力:
 *   - cfg.tokenUrl: 预取地址(响应体含 token 的任意端点); 支持 {url} 占位符
 *     (=当前请求 URL 的 encodeURIComponent, 外部转换代理形态)
 *   - cfg.tokenPattern: 提取表达式 — 'regex:' 前缀=正则(取第一捕获组, 无捕获组取全匹配);
 *     否则按 JSON 点路径(如 'data.token', 语法同 parser.jsonGet)
 *   - cfg.tokenInjection: 'url'=替换请求 URL 中的 {token} / %7Btoken%7D 占位符
 *     (规则 const 模板不认识的 {token} 占位符可用百分号编码形态存活到 fetch 时),
 *     无占位符时追加 ?token=/&token= 查询参数; 'header'=注入请求头 tokenHeaderName(默认 X-Token)
 *   - 预取失败/提取为空 → 静默降级为无 token 直连(不硬断链路);
 *     同 (host+tokenUrl+pattern) 30s 进程内缓存, 防逐章双请求拖慢与预取端限流
 *   注: bqg713 现状为【按章 AES-CBC 加密参数】型 token(每次请求需对 {id,chapterid}
 *   加密, 密钥派生自站点混淆 JS), 不属"可预取 token"形态, 本钩子无法表达 ——
 *   该站仍需站点专属解密或外置转换代理(见 worklog bb-d 留档), 钩子面向通用形态 */
const TOKEN_CACHE_TTL_MS = 30_000
/** 容量上限(rr-c3): {url} 占位符形态(生产 bqg713 规则 tokenUrl=…/rewrite?url={url} 在用)
 *  按解析后 URL 逐章分键, TTL 仅在"同键再次命中"时惰性删过期条目 —— 逐章单次访问的键
 *  永不回收, 长任务 Map 无界增长(probe-rr-c3-token-cache 实证: 800 目标→800 条目, 人为
 *  过期条目新写入后仍存活)。超限先全表清扫过期条目, 仍超限按插入序删最旧; 固定 tokenUrl
 *  (会话型)形态每 host 恒 1 条, 上限永不触及, 缓存语义零变化 */
const TOKEN_CACHE_MAX = 256

function tokenCacheTrim(cache: Map<string, { token: string; at: number }>) {
  if (cache.size <= TOKEN_CACHE_MAX) return
  const now = Date.now()
  for (const [k, e] of cache) {
    if (now - e.at >= TOKEN_CACHE_TTL_MS) cache.delete(k)
  }
  while (cache.size > TOKEN_CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

const globalForToken = globalThis as unknown as { __novelTokenPrefetch_v1?: Map<string, { token: string; at: number }> }
function tokenCache(): Map<string, { token: string; at: number }> {
  if (!globalForToken.__novelTokenPrefetch_v1) globalForToken.__novelTokenPrefetch_v1 = new Map()
  return globalForToken.__novelTokenPrefetch_v1
}

/** token 提取: 'regex:' 前缀=正则第一捕获组(无捕获组取全匹配), 否则 JSON 点路径。
 *  JSON 路径惰性 import parser(其顶层依赖 fetchPage, 避免模块环) */
async function extractToken(body: string, pattern: string): Promise<string> {
  if (!body) return ''
  const p = (pattern || '').trim()
  if (!p) return ''
  if (p.startsWith('regex:')) {
    try {
      const m = new RegExp(p.slice(6)).exec(body)
      return m ? (m[1] ?? m[0] ?? '').trim() : ''
    } catch { return '' }
  }
  try {
    const { parseJsonBody, jsonGet, jsonToString } = await import('./parser')
    const root = parseJsonBody(body)
    if (root === undefined) return ''
    return jsonToString(jsonGet(root, p)).trim()
  } catch { return '' }
}

/** token 预取(带 30s 进程内缓存): 失败返回 ''(静默降级, 不硬断链路) */
async function prefetchToken(targetUrl: string, cfg: FetchConfig, ua: string): Promise<string> {
  const tokenUrl = (cfg.tokenUrl || '').trim()
  const pattern = (cfg.tokenPattern || '').trim()
  if (!tokenUrl || !pattern) return ''
  let real = tokenUrl
  if (real.includes('{url}')) real = real.replace('{url}', encodeURIComponent(targetUrl))
  // 缓存键用【解析后】预取 URL(bb-g 修复): 原 tokenUrl 原串含 {url} 占位符时, 同 host 30s 内
  // 所有目标 URL 共享同一缓存槽 —— 第二章复用第一章的 f(url) token 必被目标端 403。
  // 固定 tokenUrl(会话型)时 real === tokenUrl, 缓存语义不变
  const cacheKey = `${originHost(targetUrl)}|${real}|${pattern}`
  const cached = tokenCache().get(cacheKey)
  if (cached && Date.now() - cached.at < TOKEN_CACHE_TTL_MS) return cached.token
  try {
    const body = await fetchHttpWithCurlFallback(real, cfg, ua)
    const token = await extractToken(body, pattern)
    if (token) {
      const cache = tokenCache()
      cache.set(cacheKey, { token, at: Date.now() })
      tokenCacheTrim(cache) // rr-c3: 有界化(修前逐章分键条目永不清扫 → 长任务无界增长)
    }
    return token
  } catch { return '' }
}

// ---------- 镜像域名自动故障切换 (dd-b) ----------
/**
 * 场景: bqg713 系站点正文 API 钉死单域(apibi.cc), 域死则全站章节全失败, 换模板域名
 * 需手工平移。引擎级通用能力: FetchConfig.mirrorDomains 配置镜像组, 失败驱动逐 host
 * 重写重试(transport 级, 本文件内闭环)。
 * 设计裁定(存档 worklog dd-b):
 *  - 镜像组 = URL 自身 host + mirrorDomains 全部条目(通用口径: URL host 无须出现在
 *    列表内, 组内即触发); 组以 URL host 打头, "从当前 host 的下一个开始/环形回绕"语义
 *    由构造保证(首尝试即当前 host, 逐个后移, 至多组大小次);
 *  - 触发条件 transport 级: 网络错误/超时(无 status)与 HTTP 403/5xx; 404 与 2xx/3xx
 *    不触发(404=资源不存在, 换镜像无意义, 存档裁定); 401/412/429 等其余 4xx 亦不触发
 *    (auto 引擎下交既有浏览器升级链处理, 与镜像职责正交);
 *  - hostGate 关系: 镜像重试在本层(fetchPage 内)完成, 不经 hostGate 闸门 —— 故障切换是
 *    失败驱动的低频路径且至多组大小次有界, 按新 host 重新排队会显著复杂化计账且收益为零
 *    (runner.gateFetch 对整个 fetchPage 调用持一个闸门槽, 内部镜像重试随行同槽);
 *  - 每个镜像 host 独立走完整 fetchPageOnce 流程(token 预取 {url} 占位符按重写后 URL
 *    取值 → 逐章 token 天然按镜像域重签, 代理池/回环豁免/UA/Cookie 逻辑照常);
 *    不做跨请求"上次好域"记忆(有状态缓存会延迟故障发现, 保持无状态可测);
 *  - fetchBinary(封面等静态资源)刻意不接镜像: 非内容链路且失败优雅降级 null。
 */
const MAX_MIRROR_HOSTS = 10

/** 镜像组解析: URL host 打头 + mirrorDomains 逗号分隔条目(小写化/去空/去重/逐条形态
 *  校验, 上限 MAX_MIRROR_HOSTS; 与 URL host 相同的条目剔除)。未配置或 URL 不可解析
 *  → 返回空(单 host 直通, 零行为变化) */
export function mirrorGroupFor(url: string, cfg: Pick<FetchConfig, 'mirrorDomains'>): string[] {
  const raw = (cfg.mirrorDomains || '').trim()
  if (!raw) return []
  let host = ''
  try { host = new URL(url).host.toLowerCase() } catch { return [] }
  if (!host) return []
  const seen = new Set<string>([host])
  const group = [host]
  for (const item of raw.split(',')) {
    const s = item.trim().toLowerCase()
    if (!s || seen.has(s) || !isValidMirrorHost(s) || group.length >= MAX_MIRROR_HOSTS + 1) continue
    seen.add(s)
    group.push(s)
  }
  return group
}

/** host 重写: 仅换 hostname(条目带 :port 时连 port 一起换, 条目缺省端口则保留原 port),
 *  scheme/path/query/fragment 原样保留。URL 不可解析返回 null(调用方跳过该镜像) */
export function rewriteMirrorHost(url: string, hostEntry: string): string | null {
  try {
    const u = new URL(url)
    const idx = hostEntry.lastIndexOf(':')
    if (idx > 0) {
      u.hostname = hostEntry.slice(0, idx)
      u.port = hostEntry.slice(idx + 1)
    } else {
      u.hostname = hostEntry
    }
    return u.toString()
  } catch {
    return null
  }
}

/** 镜像切换触发判定: 有显式 status 时仅 403/5xx 可切换; 无 status = 网络层错误/超时
 *  (DNS 失败/连接拒绝/TLS/AbortError) —— 域名级故障的典型形态, 可切换。
 *  404(资源不存在, 换镜像无意义, 存档裁定)/3xx/其余 4xx 不触发 */
export function isMirrorSwitchableError(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status
  if (typeof status === 'number' && Number.isFinite(status) && status > 0) {
    return status === 403 || (status >= 500 && status <= 599)
  }
  return true
}

// ---------- 统一入口 ----------
export interface FetchResult {
  html: string
  engine: 'http' | 'browser'
  blocked: boolean
}

/**
 * 统一抓取入口: 未配置 mirrorDomains 时单 host 直通 fetchPageOnce(与历史行为逐字节一致);
 * 配置后按镜像组失败驱动切换(dd-b, 语义见镜像段注释)
 *
 * 请求合并(3a 效率优化): 同一 URL 的并发请求共享同一 in-flight Promise —— 两个并行任务
 * 目标同一章节 URL 时(如 autoRefresh 与手动任务重叠), 第二个调用直接 await 第一个的
 * Promise 而非重复发请求。合并键仅 URL(不同 engine/proxy 的结果仍是"该 URL 的页面",
 * browser 版本更准确, 合并到 browser 结果反而是提升); Map 入口在 Promise 定局后 finally
 * 清除, 无 TTL 泄漏。hostGate 槽位仍各自独立获取/释放(语义不变, 合并仅省 HTTP 请求本身)。
 */
const inflightFetches = new Map<string, Promise<FetchResult>>()
export async function fetchPage(url: string, cfgOverride?: Partial<FetchConfig>): Promise<FetchResult> {
  // 请求合并: 同 URL 已有 in-flight 请求时直接 await 共享 Promise(省重复 HTTP 请求)
  const existing = inflightFetches.get(url)
  if (existing) return existing
  const p = fetchPageInner(url, cfgOverride).finally(() => inflightFetches.delete(url))
  inflightFetches.set(url, p)
  return p
}

/** fetchPage 真实逻辑(合并层之下) */
async function fetchPageInner(url: string, cfgOverride?: Partial<FetchConfig>): Promise<FetchResult> {
  // an 轮: 接线 proxy-config — FOREIGN_PROXY_URL/PROXY_URL 环境变量自动注入
  // (仅当 cfgOverride 无 proxyUrl 时填充, 尊重规则自身的代理配置优先级)
  const cfg: FetchConfig = { ...DEFAULT_FETCH_CONFIG, ...applyProxyToConfig(cfgOverride ?? {}) as Partial<FetchConfig> }
  const group = mirrorGroupFor(url, cfg)
  if (group.length <= 1) return fetchPageOnce(url, cfg)
  let lastErr: unknown = null
  for (let i = 0; i < group.length; i++) {
    const hostUrl = rewriteMirrorHost(url, group[i])
    if (!hostUrl) continue
    try {
      return await fetchPageOnce(hostUrl, cfg)
    } catch (e) {
      lastErr = e
      // 不可切换错误(404/3xx/其余4xx)原样上抛: 换镜像无意义, 错误语义与单 host 契约一致
      if (!isMirrorSwitchableError(e)) throw e
      console.warn(
        `[fetcher] 镜像切换: ${group[i]} 失败(${String((e as Error)?.message || e).slice(0, 120)}), ` +
        (i + 1 < group.length ? `改试下一镜像 ${group[i + 1]}` : `镜像组已尽(共${group.length}个 host)`)
      )
    }
  }
  throw lastErr ?? new Error('抓取失败(镜像组全部尝试失败)')
}

/**
 * Token 挑战 HTTP 求解器(ixdzs/101kks 系"正在验证浏览器"盾):
 * 页面 body 内嵌 `let token = "..."` 并执行 `location.href = pathname + "?challenge=" + token`,
 * 纯 HTTP 即可求解 —— 取 token → 带 Cookie 请求 原地址+challenge 参数 → 得真实页面。
 * 求解后新 Cookie 已随响应写入 jar, 后续请求直连。
 * 返回 null 表示不匹配该模式或求解后仍被拦(交回上层升级链)。
 */
async function trySolveTokenChallenge(url: string, html: string, cfg: FetchConfig, ua: string): Promise<string | null> {
  if (!html || html.length > 5000) return null
  const m = html.match(/token\s*=\s*"([A-Za-z0-9+/=_-]{20,})"/)
  // 必须同时命中 "?challenge=" 拼接模式才认: 防止 CF "Attention Required" 等无关拦截页
  // 里的 challenge-platform 字样误触发求解(白烧两跳请求)
  if (!m || !/["'`]\s*\?\s*challenge\s*=?|challenge\s*=\s*"?["'`+]|\+\s*encodeURIComponent/i.test(html)) return null
  const challengeUrl = `${url}${url.includes('?') ? '&' : '?'}challenge=${encodeURIComponent(m[1])}`
  try {
    const solved = await fetchHttpWithCurlFallback(challengeUrl, cfg, ua)
    return looksBlocked(solved) ? null : solved
  } catch {
    return null
  }
}

/** 单 host 完整抓取流程(原 fetchPage 本体): token 预取 → HTTP 重试链 → auto 浏览器升级。
 *  每个镜像 host 独立走一遍完整流程 —— token 预取 {url} 占位符按当前 host 的 URL 取值,
 *  逐章 token 天然按镜像域重签(与 token 钩子组合的正确性来源, verify-dd-b-mirror ④ 实证);
 *  auto 引擎两条出口错误附加 .status=lastStatus: 镜像层按状态判定可切换性(纯网络错误
 *  无 status 天然可切换; 404 等不可切换错误透传状态后仍不可切换) */
async function fetchPageOnce(url: string, cfg: FetchConfig): Promise<FetchResult> {
  // hh-c: scrapling 桥分流 —— fetchMode='scrapling-*' 时整次抓取交桥代发, 目标侧响应
  // 如实返回(不双发); native 专有步骤(token 预取/autoCookie/Cookie 重试/浏览器升级链)
  // 跳过, 隐身能力由桥内 Scrapling Fetcher 承担。桥不可达/桥内异常 → null → 落入下方
  // 既有 native 链降级一次(warn 日志在 fetchViaScraplingBridge 打出)。非法 fetchMode
  // 在 sanitize 白名单已丢弃, scraplingModeOf 此处再兜底(运行时对象直改注入防线)。
  // 未配置 fetchMode / 'native' → scraplingModeOf=null, 下方原流程零行为变化
  const slMode = scraplingModeOf(cfg.fetchMode)
  if (slMode) {
    const bridged = await fetchViaScraplingBridge(url, cfg, slMode)
    if (bridged) {
      const blocked = looksBlocked(bridged.html)
      if (blocked) {
        console.warn(`[fetcher] scrapling(${slMode}) 内容疑似被拦截(HTTP ${bridged.status}): ${url.slice(0, 160)}`)
      }
      return { html: bridged.html, engine: 'http', blocked }
    }
  }

  // 59-A: ua 改 let —— 被拦截重试时换 UA 家族(pickUaFromDifferentFamily)需重新赋值,
  // 让后续 retry 与浏览器升级链都用新 UA(原 const ua 在重试链内不变, 同家族 UA 反复
  // 撞 WAF 的 UA 家族封锁无法脱困)
  let ua = pickUaFor(originHost(url), cfg)

  // 通用 token 预取(bb-d): tokenUrl+tokenPattern 配置齐全时先取 token, 再按 tokenInjection
  // 注入('url'=URL 占位符替换/查询参数追加, 'header'=请求头); 未配置/预取失败原样直连
  let reqUrl = url
  let effCfg: FetchConfig = cfg
  if ((cfg.tokenUrl || '').trim() && (cfg.tokenPattern || '').trim()) {
    const token = await prefetchToken(url, cfg, ua)
    if (token) {
      if (cfg.tokenInjection === 'header') {
        // 请求头名同样清洗控制字符与冒号(与 curl 头注入防护同口径)
        const name = (cfg.tokenHeaderName || 'X-Token').replace(/[\r\n\0:]+/g, '').trim() || 'X-Token'
        // 头【值】同样清洗控制字符(bb-g 修复): token 来自远端预取响应体, 值含 CR/LF 时
        // bun fetch Headers 直接抛 TypeError(硬断链路) / curl 值被空格化、语义破坏 ——
        // 剥除后仍非空才注入, 否则按预取失败同口径静默降级直连
        const safeToken = token.replace(/[\x00-\x1f\x7f]+/g, '').trim()
        if (safeToken) effCfg = { ...cfg, headers: { ...cfg.headers, [name]: safeToken } }
      } else {
        const enc = encodeURIComponent(token)
        if (reqUrl.includes('{token}')) reqUrl = reqUrl.replace('{token}', enc)
        else if (/%7Btoken%7D/i.test(reqUrl)) reqUrl = reqUrl.replace(/%7Btoken%7D/i, enc)
        else {
          // 查询参数追加必须在 #fragment 之前(bb-g 修复): fragment 后的 query 服务端不可见,
          // 原「直接尾追」会把 token 落进锚点导致目标端永远收不到
          const h = reqUrl.indexOf('#')
          const sep = reqUrl.includes('?') ? '&' : '?'
          reqUrl = h >= 0 ? reqUrl.slice(0, h) + sep + 'token=' + enc + reqUrl.slice(h) : reqUrl + sep + 'token=' + enc
        }
      }
    }
  }

  const domain = originHost(reqUrl)

  // 反反爬升级(2025): 补 451(Unavailable For Legal Reasons)—— 部分源站用 451 作软封锁,
  // 原只含 403/412/429/503, 451 被当普通错误丢弃, 错过 Cookie 重试/浏览器升级窗口
  const fallbackStatus = cfg.browserFallbackStatus || [403, 412, 429, 451, 503]
  let lastErr: any = null
  let lastStatus = 0

  // 强制浏览器
  if (cfg.engine === 'browser') {
    const html = await renderWithBrowser(reqUrl, effCfg, ua)
    // 浏览器结果同样过拦截判定: 裸 Playwright 降级路径不识别挑战页, 原先固定 blocked=false
    // 会把盾页当正常内容返回, 上层解析入库产生脏书(obscura 路径已有挑战抛错, 此处是双保险)
    return { html, engine: 'browser', blocked: looksBlocked(html) }
  }

  // ba: 反反爬 — 诱饵请求. 仅 HTTP/auto 引擎(browser/scrapling 已自洽). fire-and-forget,
  // 不阻塞真实请求; 详见 maybeFireDecoy 注释. 放在 browser 早退之后、token 预取之后:
  // 诱饵用最终 reqUrl/effCfg/ua(含 token 注入后的配置), 与真实请求共享同一身份指纹组.
  maybeFireDecoy(reqUrl, effCfg, ua)

  // HTTP 尝试(带重试)
  // Cookie 挑战重试(修复 guichuideng.info 场景): 首访 403 响应携带 Set-Cookie
  // (autoCookie 已存入 jar), 带新 Cookie 重发一次 HTTP 即可 200 —— 因此
  // fallbackStatus 命中时, 若本次响应刚种下新 Cookie 或返回体是 JS 挑战壳,
  // 不立即 break 升级浏览器, 而是继续下一轮(带新 Cookie), 最多追加 2 次;
  // 追加用尽仍失败才 break 升级。429/503 仍走原退避重试路径。
  const baseAttempts = (cfg.retries ?? 0) + 1
  const MAX_COOKIE_RETRIES = 2
  // 57-A: 429 专用指数退避计数器 —— 不受 cfg.retries 约束(默认 retries=0 时原 ff-b④ 的
  // `attempt < baseAttempts + cookieRetries` 条件天然不满足, 429 直接 break 升级浏览器,
  // 限流站点反复触发浏览器渲染开销大且无效)。429 是源站限流信号, 退避等待后重试同一 HTTP
  // 链即可; 上限 4 次(1s+2s+4s+8s=15s 总等待), 用尽再 break 升级。Retry-After 头优先
  // (服务端给多少歇多久, 钳 8s 防单请求过长占 hostGate 槽位; hostgate 侧另有 30s 全局冷却
  // 兜底, 此处是单请求级补充, 覆盖 rules/test 测试路由直连等不经 gateFetch 的场景)。
  const MAX_RATE_LIMIT_RETRIES = 4
  let cookieRetries = 0
  let rateLimitRetries = 0
  let attempt = 0
  while (attempt < baseAttempts + cookieRetries + rateLimitRetries) {
    attempt++
    const cookiesBefore = cookieJar.count(domain, cfg.scope)
    try {
      let html = await fetchHttpWithCurlFallback(reqUrl, effCfg, ua)
      // Token 挑战 HTTP 求解: 命中"正在验证浏览器"式 token 重定向盾时, 纯 HTTP 取 token 重放,
      // 免浏览器升级(ixdzs/101kks 系)。http 与 auto 引擎均受益
      if (looksBlocked(html)) {
        const solved = await trySolveTokenChallenge(reqUrl, html, effCfg, ua)
        if (solved) html = solved
      }
      if (cfg.engine === 'http') return { html, engine: 'http', blocked: looksBlocked(html) }
      if (!looksBlocked(html)) return { html, engine: 'http', blocked: false }
      // auto 模式: 200 但内容疑似挑战壳 —— 若刚种下新 Cookie 或响应体是 JS 跳转壳,
      // 与 403 场景同策略追加带 Cookie 重试(有的站以 200+跳转壳代替 403), 用尽再升级浏览器
      const gotNewCookieOk = cookieJar.count(domain, cfg.scope) > cookiesBefore
      if ((gotNewCookieOk || isJsChallenge(html)) && cookieRetries < MAX_COOKIE_RETRIES) {
        cookieRetries++
        // 59-A: 200+挑战壳重试时换 UA 家族 —— WAF 可能按 UA 家族封锁, 同家族 UA 换版本无效
        ua = pickUaFromDifferentFamily(domain, ua, cfg)
        await new Promise((r) => setTimeout(r, 350))
        continue
      }
      // 极短拦截体(纯 JSON 业务错误/空壳, <4KB, 非 JS 挑战页): browser 升级收益低,
      // 先换 UA 家族 HTTP 级重试一次 —— 实测 aaawz 对"突发连发"极敏感(6 请求/12s 脉冲
      // 即触发 error:1, 单请求/45s 持续放行), 家族轮换至多 1 次 + 3s 间隔压低突发度,
      // 深度恢复交给调用方跨窗口重试; 判据用短体而非 challenge 特征, 真挑战页(内容
      // 丰富)不在此续耗, 照旧升级浏览器
      if (html.length < 4096 && cookieRetries < 1) {
        cookieRetries++
        ua = pickUaFromDifferentFamily(domain, ua, cfg)
        await new Promise((r) => setTimeout(r, 3000))
        continue
      }
      lastErr = new Error('内容疑似被拦截(验证码/JS挑战)')
      break
    } catch (e: any) {
      lastErr = e
      lastStatus = e?.status || 0
      const bodyHtml: string = e?.bodyHtml || ''
      // Token 挑战求解(错误路径): 403/412 响应体同样可能是 token 挑战页, 求解成功视同成功
      if (bodyHtml && looksBlocked(bodyHtml)) {
        const solved = await trySolveTokenChallenge(reqUrl, bodyHtml, effCfg, ua)
        if (solved) return { html: solved, engine: 'http', blocked: false }
      }
      if (fallbackStatus.includes(lastStatus)) {
        const gotNewCookie = cookieJar.count(domain, cfg.scope) > cookiesBefore
        if ((gotNewCookie || isJsChallenge(bodyHtml)) && cookieRetries < MAX_COOKIE_RETRIES) {
          cookieRetries++
          // 59-A: 403/412/429/503 Cookie 重试时换 UA 家族 —— 同家族 UA 反复撞 WAF 封锁无法脱困
          ua = pickUaFromDifferentFamily(domain, ua, cfg)
          await new Promise((r) => setTimeout(r, 350))
          continue // 带刚种下的新 Cookie 重发
        }
        // ff-b③: 403 且罐中已有会话但无新 Cookie —— 疑"陈旧会话 Cookie 被目标端拒绝"
        // (挑战 Cookie 与出口 IP/UA 绑定, 出口轮换后旧罐变毒药)。清空该域罐以全新会话
        // 重试一次(有 cookieRetries 上限兜底不死循环); 罐为空则直接 break 升级浏览器
        if (lastStatus === 403 && cookieJar.count(domain, cfg.scope) > 0 && cookieRetries < MAX_COOKIE_RETRIES) {
          cookieJar.clear(domain, cfg.scope)
          cookieRetries++
          // 59-A: 陈旧会话清罐重试同样换 UA 家族 —— 旧 Cookie 与旧 UA 绑定, 换 UA + 清罐 = 全新身份
          ua = pickUaFromDifferentFamily(domain, ua, cfg)
          await new Promise((r) => setTimeout(r, 350))
          continue
        }
        // ff-b④: 429/瞬时 5xx(500/502/504) 且重试额度未用尽 → 指数退避重试 HTTP 级
        // (1s×2^n 封顶 8s; 瞬时故障升级浏览器收益低)。retries=0(默认)时 baseAttempts=1
        // 额度天然耗尽 → 5xx 行为与原先完全一致(break 升级), 仅显式配 retries≥1 的规则享受 5xx 退避。
        // 503 不参与(常为 CF 挑战壳, 保留升级浏览器语义); 超时不在此路径(isFetchTimeout 另行喂 hostGate)
        // 57-A: 429 拆出独立重试链 —— 不受 cfg.retries 约束, 默认 retries=0 时也享受 4 次指数退避
        // (1s/2s/4s/8s), Retry-After 头优先(钳 8s 防过长占 hostGate 槽位)。原 429 与 5xx 共用
        // `attempt < baseAttempts + cookieRetries` 条件导致默认配置下 429 零重试直接升级浏览器,
        // 限流站点反复触发浏览器渲染开销大且无效; 429 是源站限流信号, 退避等待后重试同一 HTTP 链即可
        if (lastStatus === 429 && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
          rateLimitRetries++
          // 59-A: 429 退避重试换 UA 家族 —— 限流可能针对特定 UA 家族, 换家族给重试新指纹
          ua = pickUaFromDifferentFamily(domain, ua, cfg)
          // Retry-After 头优先(服务端给多少歇多久); 缺失/非法/≤0 时用指数退避 1s/2s/4s/8s
          const raMs = typeof e?.retryAfterMs === 'number' && e.retryAfterMs > 0 ? e.retryAfterMs : 0
          const delay = raMs > 0
            ? Math.min(raMs, 8000)
            : Math.min(1000 * Math.pow(2, rateLimitRetries - 1), 8000)
          await new Promise((r) => setTimeout(r, delay))
          continue
        }
        if (
          (lastStatus === 500 || lastStatus === 502 || lastStatus === 504) &&
          attempt < baseAttempts + cookieRetries + rateLimitRetries
        ) {
          const delay = Math.min(1000 * Math.pow(2, attempt - 1), 8000)
          await new Promise((r) => setTimeout(r, delay))
          continue
        }
        break
      }
      await new Promise((r) => setTimeout(r, 400 * attempt))
    }
  }

  // 本轮 HTTP 全部失败: 释放该域 UA 钉扎, 下次抓取换新 UA 再试
  domainUa.delete(domain)

  // auto: 升级浏览器渲染
  if (cfg.engine === 'auto') {
    const ok = await checkBrowser()
    if (ok) {
      try {
        const html = await renderWithBrowser(reqUrl, effCfg, ua)
        return { html, engine: 'browser', blocked: looksBlocked(html) }
      } catch (e: any) {
        const err: any = new Error(`HTTP(${lastStatus || lastErr?.message}) 与浏览器渲染均失败: ${e?.message?.slice(0, 100)}`)
        err.status = lastStatus
        // ab-b: 合成错误透传底层 429 的 Retry-After(gateFetch 抛错路径靠它精确感知限流冷却)
        if (lastErr && typeof lastErr.retryAfterMs === 'number') err.retryAfterMs = lastErr.retryAfterMs
        throw err
      }
    }
    const err: any = new Error(
      `抓取失败(${lastStatus || lastErr?.message || '被拦截'})且浏览器渲染引擎不可用; 可安装chromium或在规则中配置Cookie/UA`
    )
    err.status = lastStatus
    // ab-b: 同上, 合成错误透传 Retry-After(缺失/非法时不挂字段 → 上层 30s 兜底)
    if (lastErr && typeof lastErr.retryAfterMs === 'number') err.retryAfterMs = lastErr.retryAfterMs
    throw err
  }
  throw lastErr || new Error('抓取失败')
}

/** 获取二进制资源(封面等).
 *  27-A 反反爬增强:
 *   ① 出口代理支持: 经 pickProxyFor 选路 + bun fetch RequestInit.proxy(http/https)或
 *      curl 兜底(socks5). 原实现直接 fetch(url) 暴露真实 IP, 站点侧"HTML 经代理 IP + 封面
 *      经真实 IP"判定为同 bot 会话, 反爬关联指纹;
 *   ② 逐跳 Set-Cookie 收集: 与 fetchHttp 同款 manual 重定向循环, 每跳 Set-Cookie 归属到
 *      该跳 origin 域键, 中间跳种下的 tracking cookie 不丢失. 原实现 redirect:'follow'
 *      只收最终一跳, CDN 重定向种的 tracking cookie 全丢;
 *   ③ 资源请求指纹头组: buildHeaders({ fingerprint: 'image' }) 注入 Sec-Fetch-Dest:image /
 *      Sec-Fetch-Mode:no-cors(真实 Chrome 加载图片必带, 原实现缺这些头是爬虫指纹);
 *   ④ Accept 按 UA 家族: Safari 不发 avif, Firefox 不发 avif —— 全 UA 通用 avif 是指纹,
 *      用 acceptImageForUa(ua) 派生
 */
export async function fetchBinary(
  url: string,
  cfgOverride?: Partial<FetchConfig>
): Promise<{ buf: Buffer; contentType: string } | null> {
  const cfg: FetchConfig = { ...DEFAULT_FETCH_CONFIG, ...cfgOverride }
  const ua = pickUaFor(originHost(url), cfg)
  // 大文件内存保护: 封面等资源超过上限直接放弃, 防异常站点回 4GB 响应拖爆内存
  const MAX_BINARY_BYTES = 25 * 1024 * 1024
  const timeoutMs = cfg.timeout && cfg.timeout > 0 ? cfg.timeout : 20000
  const proxy = pickProxyFor(url, cfg)
  // 27-A: 资源请求指纹头组(Sec-Fetch-Dest:image / Mode:no-cors / Site: 按 Referer 推导),
  // 并把 Accept 头按 UA 家族派生(Safari 不发 avif); 覆盖 buildHeaders 默认文档 Accept
  const baseHeaders = buildHeaders(url, cfg, ua, { fingerprint: true })
  baseHeaders.Accept = acceptImageForUa(ua)
  if (baseHeaders['Sec-Fetch-Dest']) baseHeaders['Sec-Fetch-Dest'] = 'image'
  if (baseHeaders['Sec-Fetch-Mode']) baseHeaders['Sec-Fetch-Mode'] = 'no-cors'
  // Sec-Fetch-User 仅文档导航发送, 资源请求不发, 删除避免指纹矛盾
  delete baseHeaders['Sec-Fetch-User']
  // Upgrade-Insecure-Requests 仅文档导航发送, 资源请求不发, 删除避免指纹矛盾
  delete baseHeaders['Upgrade-Insecure-Requests']
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let hopUrl = url
    let prevHopUrl = ''
    let res: Response | null = null
    // 37-A: node 运行时(undici)静默忽略 RequestInit.proxy, 配置了代理仍走真实 IP →
    // "HTML 经代理 IP + 封面经真实 IP"被站点侧 IP 关联识别为同 bot 会话(27-A 注释已声明
    // 但实现漏修)。bun 运行时仅支持 http/https 代理(socks5 抛 UnsupportedProxyProtocol 由
    // catch 兜底); node 运行时一律不传 proxy 直连(语义仍优于"静默伪装直连"), 一次性 warn
    // 48-A: warn 标志提升为模块级 —— 原实现每次 fetchBinary 调用都重置 __fbProxyDropWarned=false,
    // 封面批量下载(逐本封面)时 warn 日志逐本刷屏, 淹没真实诊断信息. 模块级后全进程仅 warn 一次
    let effProxy = ''
    if (proxy) {
      if (PROXY_FETCH_SUPPORTED) {
        effProxy = proxy
      } else if (!fetchBinaryProxyDropWarned) {
        fetchBinaryProxyDropWarned = true
        console.warn('[fetcher] fetchBinary: node 运行时(undici)静默忽略 RequestInit.proxy, 已降级直连避免暴露真实 IP; 建议 bun 运行时或 curl 链')
      }
    }
    // 27-A: 逐跳 manual 重定向(与 fetchHttp 同款), 每跳 Set-Cookie 归属到该跳 origin 域键.
    // 上限 MAX_REDIRECT_HOPS=20, 与 fetchHttp 一致; 跨 scheme 仅放行 http→https 升级
    for (let hop = 0; ; hop++) {
      if (hop > MAX_REDIRECT_HOPS) {
        try { res?.body?.cancel().catch(() => {}) } catch { /* ignore */ }
        return null
      }
      const headers = { ...baseHeaders }
      // 第二跳起把前一跳 URL 作 Referer(真实浏览器口径); bc: 按 strict-origin-when-cross-origin
      // 策略裁剪——跨源跳仅发 origin, HTTPS→HTTP 降级不发(与 buildHeaders 同款策略, 对齐 Chrome)
      if (prevHopUrl) {
        const policyReferer = applyReferrerPolicy(prevHopUrl, hopUrl)
        if (policyReferer) headers.Referer = policyReferer
        // Sec-Fetch-Site 跟随 Referer 关系重新推导(用原始 prevHopUrl 推导, 不受裁剪影响)
        if (headers['Sec-Fetch-Site']) headers['Sec-Fetch-Site'] = secFetchSite(prevHopUrl, hopUrl)
      }
      const init: RequestInit & { proxy?: string } = { headers, signal: controller.signal, redirect: 'manual' }
      if (effProxy) init.proxy = effProxy
      let hopRes: Response
      try {
        hopRes = await fetch(hopUrl, init)
      } catch (e: any) {
        // bun socks5 不支持等代理即时失败: 无代理重试一次(与 fetchHttpWithCurlFallback 兜底语义一致)
        if (effProxy && /UnsupportedProxyProtocol|proxy/i.test(String(e?.message || e))) {
          const init2: RequestInit = { headers, signal: controller.signal, redirect: 'manual' }
          hopRes = await fetch(hopUrl, init2)
        } else {
          throw e
        }
      }
      res = hopRes
      if (cfg.autoCookie !== false) {
        const setCookies = typeof hopRes.headers.getSetCookie === 'function' ? hopRes.headers.getSetCookie() : []
        if (setCookies.length) cookieJar.store(originHost(hopUrl), setCookies, cfg.scope)
      }
      const location = hopRes.headers.get('location')
      if (hopRes.status >= 300 && hopRes.status < 400 && location) {
        // 3xx 响应体从不读取, 显式 cancel 释放连接(同 fetchHttp 口径)
        try { void hopRes.body?.cancel().catch(() => {}) } catch { /* ignore */ }
        let next: URL
        try {
          next = new URL(location, hopUrl)
        } catch {
          return null
        }
        if (next.protocol !== new URL(hopUrl).protocol) {
          const upgrade = new URL(hopUrl).protocol === 'http:' && next.protocol === 'https:'
          if (!upgrade) return null
        }
        prevHopUrl = hopUrl
        hopUrl = next.toString()
        continue
      }
      break
    }
    if (!res || !res.ok) {
      try { res?.body?.cancel().catch(() => {}) } catch { /* ignore */ }
      return null
    }
    const contentType = res.headers.get('content-type') || ''
    // Content-Length 头早退: 已知超大直接 cancel body 释放连接, 不进入流式读取
    const lenHeader = Number(res.headers.get('content-length') || 0)
    if (lenHeader > MAX_BINARY_BYTES) {
      try { await res.body?.cancel() } catch { /* ignore */ }
      return null
    }
    // 5-A OOM 守门: 流式读取 + 累计字节超 25MB 立即 cancel。
    // 原实现 Buffer.from(await res.arrayBuffer()) 先把整个响应装进内存再 post-check,
    // Content-Length 缺失/不实的恶意服务器可流式发送数百 MB 才到 post-check, 进程 OOM。
    let buf: Buffer
    if (res.body) {
      const reader = res.body.getReader()
      const chunks: Buffer[] = []
      let total = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          total += value.byteLength
          if (total > MAX_BINARY_BYTES) {
            // 抛错前先 cancel 释放底层 socket; 外层 catch 统一转 null(与原 buf.length 检查口径一致)
            await reader.cancel().catch(() => {})
            throw new Error('response too large')
          }
          chunks.push(Buffer.from(value))
        }
      }
      buf = Buffer.concat(chunks)
      // 成功读完后复核 Content-Length(若头存在且不实, 仍按实际字节数返回, 不再二次校验)
    } else {
      // res.body null(部分运行时): 回退到 arrayBuffer 一次读; Content-Length 早退已挡住大头
      buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > MAX_BINARY_BYTES) return null
    }
    return { buf, contentType }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
