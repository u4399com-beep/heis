// ============================================================
// 封面有效性守卫 — 图文区封面准入判定(用户需求: 无封面图不进图文区)
// 三层判定:
//   1) 空值: cover 为空 → 无效(SQL 层 cover not '' 已过滤, 此处兜底)
//   2) 占位图识别: 源站对无封面书返回的"暂无封面"样图 → 无效
//      识别方式: 原始字节 sha256 全等 + 16x16 灰度 aHash 汉明距离
//      (sharp 转码/缩放前后实测距离 2/256bit, 真实封面远超 → 阈值极保守)
//   3) 文件存在性: covers/xxx.webp 本地文件缺失(采集窗口期/手动清理) → 无效
// 外链 http(s) 封面本地无法校验 → 放行, 由前端 <img> onError 回退渐变占位兜底
// 判定结果内存缓存: ok 长缓存 / 坏短缓存(封面可能稍后补下载, 需及时翻转)
// ============================================================
import { createHash } from 'crypto'
import sharp from 'sharp'
import { readCover } from './storage'

/** 源站"暂无封面"占位图特征(用户先后提供两个样例 upload/cover.webp 4600B 与
 *  upload/cover (1).webp 7620B 188x270 —— 同设计不同裁切, aHash 汉明距离 134 互不命中,
 *  必须逐样例注册)。发现新样例时: 算 sha256 + aHash 向两个集合追加 */
const PLACEHOLDER_SHA256 = new Set([
  '48fc9df3a3d177f17db3632a8337073d65d0ab68fcd3cbb54c4e52e698e2a6fb', // cover.webp 4600B
  'eec4605ada7ecf8550124dd14eeedb38a2208ebdfc7d6653b849c2691a5694cd', // cover (1).webp 7620B
])
/** 各占位样例的 16x16 灰度 aHash(64 hex) */
const PLACEHOLDER_AHASHES = [
  'bfff87ff87878f038783c781cffbc7ef87cf87ffc7c087c1c603f00180018f8f', // cover.webp
  'ffffe8df40df01df077f07ff7fff6492c000fff0fff8fff8fffc1ffefffeffff', // cover (1).webp
]
/** aHash 汉明距离阈值(共 256bit): 同图经 sharp webp 转码实测 2, 真实封面典型 ≥100 */
const AHASH_HAMMING_MAX = 8

/** 16x16 灰度 aHash — 输入任意图片字节, 输出 64 hex(256bit, 每 hex 字符 4bit) */
async function aHashHex(buf: Buffer): Promise<string> {
  const raw = await sharp(buf).resize(16, 16, { fit: 'fill' }).grayscale().raw().toBuffer()
  const avg = raw.reduce((a: number, b: number) => a + b, 0) / raw.length
  let bits = ''
  for (let i = 0; i < raw.length; i++) bits += raw[i] >= avg ? '1' : '0'
  let hex = ''
  for (let i = 0; i < bits.length; i += 16) {
    hex += parseInt(bits.slice(i, i + 16), 2).toString(16).padStart(4, '0')
  }
  return hex
}

/** 两个 64-hex aHash 的汉明距离(逐 hex 字符 4bit 异或) */
function hammingHex(a: string, b: string): number {
  let d = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let x = (parseInt(a[i], 16) || 0) ^ (parseInt(b[i], 16) || 0)
    while (x) {
      d += x & 1
      x >>= 1
    }
  }
  return d
}

/** aHash 是否命中任一占位图特征 */
function isPlaceholderAhash(hex: string): boolean {
  return PLACEHOLDER_AHASHES.some((known) => hammingHex(hex, known) <= AHASH_HAMMING_MAX)
}

/** 采集侧: 下载到的封面原始字节是否为"暂无封面"占位图
 *  sha256 全等快路径优先, 未命中再算 aHash(容忍转码字节差异) */
export async function isPlaceholderSourceBytes(buf: Buffer): Promise<boolean> {
  if (!buf || buf.length === 0) return false
  if (PLACEHOLDER_SHA256.has(createHash('sha256').update(buf).digest('hex'))) return true
  try {
    return isPlaceholderAhash(await aHashHex(buf))
  } catch {
    return false // 解码失败交给 saveCoverWebp 的降级链路, 不在此判定
  }
}

// ---------------- 文件级判定(公开 API 消费) ----------------

export type CoverVerdict = 'ok' | 'missing' | 'placeholder'

const verdictCache = new Map<string, { verdict: CoverVerdict; ts: number }>()
const TTL_OK = 5 * 60_000 // 有效封面长缓存
const TTL_BAD = 60_000 // 无效短缓存: 封面可能稍后后台补下载, 需及时翻转

/** 本地封面文件判定: covers/xxx.webp → 读文件 + aHash 占位比对(带内存缓存) */
export async function checkCoverFile(cover: string): Promise<CoverVerdict> {
  const safe = cover.trim().replace(/^covers\//, '')
  if (!safe || safe.includes('/') || safe.includes('\\')) return 'missing'
  const hit = verdictCache.get(safe)
  const now = Date.now()
  if (hit && now - hit.ts < (hit.verdict === 'ok' ? TTL_OK : TTL_BAD)) return hit.verdict
  let verdict: CoverVerdict
  try {
    const buf = await readCover(safe)
    verdict = buf ? (isPlaceholderAhash(await aHashHex(buf)) ? 'placeholder' : 'ok') : 'missing'
  } catch {
    verdict = 'missing'
  }
  verdictCache.set(safe, { verdict, ts: now })
  return verdict
}

/** 封面是否可进图文区: 空值/本地文件缺失/占位图 → false; 外链放行(前端 onError 兜底) */
export async function isCoverUsable(cover: string | null | undefined): Promise<boolean> {
  const c = (cover || '').trim()
  if (!c) return false
  if (/^https?:\/\//i.test(c)) return true
  return (await checkCoverFile(c)) === 'ok'
}

/** 批量过滤: 仅保留封面可展示的条目(图文区列表/搜索/关键词路由统一消费) */
export async function filterUsableCovers<T extends { cover?: string | null }>(items: T[]): Promise<T[]> {
  if (!items.length) return items
  const flags = await Promise.all(items.map((it) => isCoverUsable(it.cover)))
  return items.filter((_, i) => flags[i])
}
