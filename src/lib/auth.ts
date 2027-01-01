// ============================================================
// 后台访问鉴权 — 口令散列(PBKDF2) + 无状态会话令牌(HMAC) + Setting 持久化
//
// 设计约束:
//  - 站点全站唯一路由 `/`(query 切换前后台), 无独立 /admin 路径可挂 middleware;
//    且 middleware 运行于 Edge 运行时不能访问 Prisma/SQLite —— 因此鉴权判定放在
//    ① page.tsx 服务端组件(渲染 AdminApp 前校验 cookie, 未登录渲染 LoginPanel)
//    ② src/app/api/_lib/http.ts 的 withAdmin(所有 /api/admin/** 路由的统一包裹)
//    两处都是 Node 运行时, 可访问 DB 与 WebCrypto。
//  - 会话令牌无状态: `${到期毫秒}.${HMAC-SHA256(会话密钥, 到期毫秒)}`, 服务端不存
//    会话表; 重启不失活, 修改口令时轮换会话密钥使旧会话全量失效。
//  - 口令散列 PBKDF2-SHA256 10 万次迭代 + 16 字节随机盐(首次使用自动初始化默认口令)。
//  - Setting 单键 `admin_auth` 存 { salt, hash, secret, updatedAt }, 30s 进程内缓存
//    兜住后台页高频校验; 修改口令/轮换密钥后立即清缓存。
// ============================================================
import { cookies, headers } from 'next/headers'
import { db } from '@/lib/db'

export const AUTH_COOKIE = 'novel_admin_session'
/** 会话有效期(毫秒): 7 天 */
const SESSION_MS = 7 * 24 * 60 * 60 * 1000
/** 首次初始化的默认口令(登录页与后台横幅会提示修改) */
export const DEFAULT_ADMIN_PASSWORD = 'admin123456'
/** 口令长度上限(与 API 入参 str() 同口径), 下限在 route 层校验 */
const PASSWORD_MAX = 64
const PBKDF2_ITERATIONS = 100_000
/** Setting 键与缓存 TTL */
const SETTING_KEY = 'admin_auth'
const CACHE_MS = 30_000

interface AuthRec {
  salt: string
  hash: string
  secret: string
  updatedAt: string
}

// ---------------- 进程内缓存(30s) ----------------
let cache: { rec: AuthRec; at: number } | null = null
function invalidateAuthCache() {
  cache = null
}

// ---------------- WebCrypto 基础(Edge/Node 通用, Node 18+ 全局可用) ----------------
function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** PBKDF2-SHA256(password, saltHex) → hex; 迭代 10 万次防暴力 */
async function pbkdf2Hex(password: string, saltHex: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)))
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return toHex(bits)
}

/** HMAC-SHA256(secret, message) → hex */
async function hmacHex(secretHex: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const raw = new Uint8Array(secretHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)))
  const key = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return toHex(sig)
}

function randomHex(bytes: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)).buffer as ArrayBuffer)
}

/** 恒时比较(防时序侧信道): 长度不一致直接 false, 等长时逐字节 XOR 累积 */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// ---------------- 记录加载与初始化 ----------------
async function loadAuthRec(): Promise<AuthRec> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.rec
  const row = await db.setting.findUnique({ where: { key: SETTING_KEY } })
  let rec: AuthRec | null = null
  if (row) {
    try {
      const v = JSON.parse(row.value) as Partial<AuthRec>
      if (typeof v.salt === 'string' && typeof v.hash === 'string' && typeof v.secret === 'string') {
        rec = { salt: v.salt, hash: v.hash, secret: v.secret, updatedAt: String(v.updatedAt ?? '') }
      }
    } catch {
      /* 损坏数据 → 重新初始化 */
    }
  }
  if (!rec) {
    // 首次使用(或数据损坏): 以默认口令初始化。写库后清缓存保证本进程立即生效。
    const salt = randomHex(16)
    rec = {
      salt,
      hash: await pbkdf2Hex(DEFAULT_ADMIN_PASSWORD, salt),
      secret: randomHex(32),
      updatedAt: new Date().toISOString(),
    }
    await db.setting.upsert({
      where: { key: SETTING_KEY },
      update: { value: JSON.stringify(rec) },
      create: { key: SETTING_KEY, value: JSON.stringify(rec) },
    })
  }
  cache = { rec, at: Date.now() }
  return rec
}

/** 当前是否仍在使用默认口令(登录页/后台横幅提示"请修改"的依据) */
export async function isDefaultPassword(): Promise<boolean> {
  const rec = await loadAuthRec()
  return timingSafeEqualHex(rec.hash, await pbkdf2Hex(DEFAULT_ADMIN_PASSWORD, rec.salt, PBKDF2_ITERATIONS))
}

/** 校验登录口令 */
export async function verifyPassword(password: string): Promise<boolean> {
  const rec = await loadAuthRec()
  return timingSafeEqualHex(rec.hash, await pbkdf2Hex(password, rec.salt))
}

/** 修改口令: 校验旧口令 → 写新散列并轮换会话密钥(全部旧会话失效) → 返回错误文案或 null */
export async function changePassword(
  oldPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!(await verifyPassword(oldPassword))) return { ok: false, error: '原口令不正确' }
  const rec = await loadAuthRec()
  const salt = randomHex(16)
  const next: AuthRec = {
    salt,
    hash: await pbkdf2Hex(newPassword, salt),
    secret: randomHex(32),
    updatedAt: new Date().toISOString(),
  }
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value: JSON.stringify(next) },
    create: { key: SETTING_KEY, value: JSON.stringify(next) },
  })
  invalidateAuthCache()
  return { ok: true }
}

// ---------------- 会话令牌(HMAC 无状态) ----------------
/** 签发会话令牌: `${到期毫秒}.${hmac}` */
export async function signSessionToken(): Promise<{ token: string; maxAge: number }> {
  const rec = await loadAuthRec()
  const exp = Date.now() + SESSION_MS
  const token = `${exp}.${await hmacHex(rec.secret, String(exp))}`
  return { token, maxAge: Math.floor(SESSION_MS / 1000) }
}

/** 校验会话令牌(未过期 + HMAC 恒时比对) */
export async function verifySessionToken(token: string | undefined | null): Promise<boolean> {
  if (!token) return false
  const dot = token.indexOf('.')
  if (dot <= 0) return false
  const expStr = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  if (!/^\d{13}$/.test(expStr)) return false
  if (Number(expStr) <= Date.now()) return false
  const rec = await loadAuthRec()
  const expect = await hmacHex(rec.secret, expStr)
  return timingSafeEqualHex(sig, expect)
}

/** 从 Request(cookie 头) 解出本站会话 cookie — 自身带 req 的 handler 用 */
export function sessionTokenFromRequest(req: Request): string | null {
  const cookie = req.headers.get('cookie') || ''
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${AUTH_COOKIE}=([^;]*)`))
  return m ? decodeURIComponent(m[1]) : null
}

/** 请求级鉴权判定(自读 cookie 头): 有效会话 → true */
export async function requestAuthed(req: Request): Promise<boolean> {
  try {
    return await verifySessionToken(sessionTokenFromRequest(req))
  } catch {
    return false
  }
}

/**
 * 请求级鉴权判定(next/headers 版): 在路由 handler / server 组件中读取
 * 动态请求 cookie 并校验 — withAdmin 与 page.tsx 后台门禁共用本函数。
 * 机器间豁免通道: 携带与 Setting.admin_machine_key 一致的 x-admin-key 头的
 * 服务器内部调用(容器 autofill 引导 / install.sh 规则导入导出)同样放行,
 * 见 getMachineKey(); 用户侧不受影响(浏览器不持有该密钥)。
 */
export async function authedFromCookies(): Promise<boolean> {
  try {
    if (await verifyMachineKeyFromHeaders()) return true
    const store = await cookies()
    return await verifySessionToken(store.get(AUTH_COOKIE)?.value)
  } catch {
    return false
  }
}

// ---------------- 机器密钥(服务器内部调用豁免通道) ----------------
const MACHINE_KEY_SETTING = 'admin_machine_key'
/** 机器密钥头名 — 与 docker/autofill.mjs、install.sh 的 curl 约定一致 */
export const MACHINE_KEY_HEADER = 'x-admin-key'
let machineKeyCache: { v: string; at: number } | null = null

/**
 * 机器密钥(64 hex): 服务器内部调用(容器自动填充/install.sh)经 x-admin-key 头
 * 免登录访问 admin API。与用户口令解耦: 改口令轮换 secret 不影响机器密钥;
 * 密钥不进浏览器, 泄露面仅限容器内进程与宿主机 install.sh。
 * 首次使用惰性生成; 30s 进程内缓存与口令记录同策略。
 */
async function getMachineKey(): Promise<string> {
  if (machineKeyCache && Date.now() - machineKeyCache.at < CACHE_MS) return machineKeyCache.v
  const row = await db.setting.findUnique({ where: { key: MACHINE_KEY_SETTING } })
  if (row && /^[0-9a-f]{64}$/.test(row.value)) {
    machineKeyCache = { v: row.value, at: Date.now() }
    return row.value
  }
  const v = randomHex(32)
  await db.setting.upsert({
    where: { key: MACHINE_KEY_SETTING },
    update: { value: v },
    create: { key: MACHINE_KEY_SETTING, value: v },
  })
  machineKeyCache = { v, at: Date.now() }
  return v
}

/** 校验请求头中的机器密钥(恒时比较); next/headers 读 x-admin-key */
async function verifyMachineKeyFromHeaders(): Promise<boolean> {
  const h = await headers()
  const raw = h.get(MACHINE_KEY_HEADER)
  if (!raw || !/^[0-9a-f]{64}$/.test(raw)) return false
  return timingSafeEqualHex(raw, await getMachineKey())
}

/** 供 entrypoint/admin-key.mjs 同款读取逻辑使用: 直接取(或惰性建)机器密钥 */
export async function ensureMachineKey(): Promise<string> {
  return getMachineKey()
}

/** 口令长度上限暴露给 route 层 */
export const AUTH_PASSWORD_MAX = PASSWORD_MAX
