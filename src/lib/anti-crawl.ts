// ============================================================
// 前台内容反爬(差异化实现, 借鉴 aaawz.cc 思路但不同算法)
// ============================================================
// aaawz.cc 方案: lz-string 压缩 + 字体字形交换(字符"蛐"字形画"分")
//               + 动态字符替换(依赖 reader_guard_id 会话)
// 我方方案(不同): 段落顺序打乱(key 派生 Fisher-Yates 置换)
//               + 每段 XOR 随机密钥流 + base64 编码
//               + 每次请求随机 16 字节密钥(响应体携带)
// 效果: 爬虫直接拿 API 得到乱序+加密的段落数组, 需逆向 JS 解码逻辑
//       (置换重现 + XOR + base64) 才能还原; 正常前端无感解码
// ============================================================

const KEY_LEN = 16

/** mulberry32 PRNG: 相同 seed 产生相同序列(编解码共享置换) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 密钥 → 32位 seed */
function seedOf(key: Uint8Array): number {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key[i]
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Fisher-Yates 洗牌(原地): order[i] = 第 i 个输出位的原始索引 */
function shuffle(order: number[], rnd: () => number): void {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    const t = order[i]; order[i] = order[j]; order[j] = t
  }
}

function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}
function fromHex(h: string): Uint8Array {
  const out = new Uint8Array(h.length >> 1)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16)
  return out
}

const TE = new TextEncoder()
const TD = new TextDecoder()

/** Uint8Array → base64(atob/btoa 浏览器与 Node 通用, 避免 Buffer 前端不可用) */
function u8ToB64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s)
}
/** base64 → Uint8Array */
function b64ToU8(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** 文本 → UTF-8 → XOR 密钥流(循环) → base64 */
function xorB64(text: string, key: Uint8Array): string {
  const buf = TE.encode(text)
  const out = new Uint8Array(buf.length)
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ key[i % key.length]
  return u8ToB64(out)
}
/** base64 → XOR 密钥流 → UTF-8 文本 */
function xorB64Dec(b64: string, key: Uint8Array): string {
  const buf = b64ToU8(b64)
  const out = new Uint8Array(buf.length)
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ key[i % key.length]
  return TD.decode(out)
}

export interface EncodedContent {
  /** 打乱顺序 + XOR + base64 后的段落数组 */
  enc: string[]
  /** 16 字节随机密钥(hex), 前端据此重现置换并 XOR 解码 */
  key: string
}

/** 编码章节正文: 段落打乱 + 每段 XOR 随机密钥 + base64 */
export function encodeContent(html: string): EncodedContent {
  if (!html) return { enc: [], key: '' }
  // 按 <p 分段(保留标签), 非 <p> 开头的残片并入首段
  const paras = html.split(/(?=<p[\s>])/i).map((s) => s.trim()).filter(Boolean)
  const key = new Uint8Array(KEY_LEN)
  crypto.getRandomValues(key)
  const order = paras.map((_, i) => i)
  shuffle(order, mulberry32(seedOf(key)))
  const enc = order.map((i) => xorB64(paras[i], key))
  return { enc, key: toHex(key) }
}

/** 解码章节正文(前端): 重现置换 + XOR 解码 + 段落重排 */
export function decodeContent(enc: string[], keyHex: string): string {
  if (!enc || !enc.length || !keyHex) return ''
  const key = fromHex(keyHex)
  const order = enc.map((_, i) => i)
  shuffle(order, mulberry32(seedOf(key)))
  // 编码时 enc[i] = 加密(原 order[i] 段) → 解码 result[order[i]] = dec(enc[i])
  const result: string[] = new Array(enc.length)
  for (let i = 0; i < enc.length; i++) result[order[i]] = xorB64Dec(enc[i], key)
  return result.join('')
}
