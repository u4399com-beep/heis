// ============================================================
// 动态字体映射表管理(aaawz.cc 字形交换反爬)
// ============================================================
// 关键事实: aaawz 的反爬字体随会话轮换 —— api-chapterlist 响应携带
// font: { family, url }(url=/static/fonts/<48-hex>.woff2), 不同会话
// 返回不同 URL, 字形→字符分配随机变化。静态映射表(旧方案)跨会话必然
// 失效(实测旧表对新字体全错: "衤"被映射成"鹪"而非"第")。
//
// 方案: 以字体 URL 哈希为缓存键, 首次遇到新字体时:
//   1. 下载 woff2 → scripts/font-maps/<hash>.woff2
//   2. spawn python3 scripts/gen-aaawz-font-map.py(字形级联匹配:
//      T1 bbox 归一化精确轮廓 + T2 结构签名唯一候选 + T3 多字体投票,
//      参照 Noto Sans/Serif + WQY + Sarasa + WenKai 五字体;
//      mock 基准: 参照集内母字体 100%, 同源异字重 99.97%, 混合多源 100%)
//   3. 产出 <hash>.json 映射表 → 进程内存缓存
// 同一字体 URL 的映射表磁盘+内存双缓存, 后续命中零开销; 会话轮换后
// 新 URL 触发再生, 旧表保留(增量重采时回退兼容)。

import { createHash } from 'crypto'
import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const MAP_DIR = 'scripts/font-maps'
const GEN_SCRIPT = 'scripts/gen-aaawz-font-map.py'
const DOWNLOAD_TIMEOUT_MS = 60_000
const GEN_TIMEOUT_MS = 300_000

/** 进程内缓存: fontUrl → 映射表(码点→真实字码点) */
const memCache = new Map<string, Map<number, number>>()
/** 并发去重: 同一字体 URL 同时多个书籍任务只触发一次生成 */
const inflight = new Map<string, Promise<Map<number, number>>>()

function mapPathFor(fontUrl: string): string {
  const hash = createHash('md5').update(fontUrl).digest('hex').slice(0, 24)
  return resolve(process.cwd(), MAP_DIR, `${hash}.json`)
}

function loadMapFromDisk(fontUrl: string): Map<number, number> | null {
  try {
    const raw = readFileSync(mapPathFor(fontUrl), 'utf8')
    const obj = JSON.parse(raw) as Record<string, number>
    const m = new Map<number, number>()
    for (const k of Object.keys(obj)) m.set(parseInt(k, 16), obj[k])
    return m.size > 0 ? m : null
  } catch {
    return null
  }
}

// browser 兜底下载: 部分站点/CDN 按 TLS 指纹区分浏览器与脚本流量(实测 aaawz 对
// 裸 fetch ECONNRESET/SSL EOF, playwright 正常) —— 裸 fetch 失败时经页面同源
// fetch 下载(浏览器 TLS 栈), base64 回传写盘。低频路径(新字体 URL 首见才触发)。
async function downloadFontViaBrowser(fontUrl: string): Promise<string> {
  const outPath = mapPathFor(fontUrl).replace(/\.json$/, '.woff2')
  const { chromium } = await import('playwright')
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  try {
    const p = await b.newPage()
    const origin = new URL(fontUrl).origin
    await p.goto(origin + '/', { waitUntil: 'commit', timeout: DOWNLOAD_TIMEOUT_MS })
    const b64 = await p.evaluate(async (u) => {
      const buf = await (await fetch(u)).arrayBuffer()
      let s = ''
      const arr = new Uint8Array(buf)
      for (let i = 0; i < arr.length; i += 0x8000) s += String.fromCharCode(...arr.subarray(i, i + 0x8000))
      return btoa(s)
    }, fontUrl)
    const buf = Buffer.from(b64, 'base64')
    if (buf.length < 1000) throw new Error(`browser 下载字体过小(${buf.length}B)`)
    await fs.mkdir(resolve(process.cwd(), MAP_DIR), { recursive: true })
    await fs.writeFile(outPath, buf)
    return outPath
  } finally {
    await b.close().catch(() => {})
  }
}

async function downloadFont(fontUrl: string): Promise<string> {
  const outPath = mapPathFor(fontUrl).replace(/\.json$/, '.woff2')
  // aaawz 对裸 fetch 偶发 ECONNRESET(实测), 3 次重试 + 指数退避
  let lastErr: unknown = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), DOWNLOAD_TIMEOUT_MS)
    try {
      const res = await fetch(fontUrl, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Referer': new URL(fontUrl).origin + '/',
          'Accept': '*/*',
        },
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 1000) throw new Error(`字体文件过小(${buf.length}B)`)
      await fs.mkdir(resolve(process.cwd(), MAP_DIR), { recursive: true })
      await fs.writeFile(outPath, buf)
      return outPath
    } catch (e) {
      lastErr = e
      if (attempt < 3) await new Promise((r) => setTimeout(r, 800 * attempt + Math.random() * 500))
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error(`字体下载失败(3次): ${lastErr instanceof Error ? lastErr.message.slice(0, 100) : String(lastErr).slice(0, 100)}`)
}

function runGenerator(fontPath: string, outJson: string): Promise<void> {
  return new Promise((promiseResolve, promiseReject) => {
    execFile(
      'python3',
      [resolve(process.cwd(), GEN_SCRIPT), fontPath, outJson],
      { timeout: GEN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, cwd: process.cwd() },
      (err, stdout) => {
        if (err) {
          const tail = String(stdout || '').split('\n').slice(-4).join(' | ')
          promiseReject(new Error(`python 生成失败: ${err.message.slice(0, 120)} ${tail.slice(0, 200)}`))
          return
        }
        promiseResolve()
      },
    )
  })
}

/**
 * 确保指定字体 URL 的映射表就绪并返回(带内存/磁盘双层缓存 + 并发去重)。
 * 失败抛错(调用方回退到静态 fontMapFile 表)。
 */
export async function ensureFontMap(fontUrl: string, log?: (msg: string) => void): Promise<Map<number, number>> {
  if (!/^https?:\/\//.test(fontUrl)) throw new Error(`非绝对 URL: ${fontUrl.slice(0, 80)}`)
  const hit = memCache.get(fontUrl)
  if (hit) return hit

  const pending = inflight.get(fontUrl)
  if (pending) return pending

  const task = (async () => {
    // 1. 磁盘缓存命中
    let m = loadMapFromDisk(fontUrl)
    if (m) {
      log?.(`动态字体映射表磁盘命中: ${m.size}条 (${fontUrl.slice(-24)})`)
      memCache.set(fontUrl, m)
      return m
    }
    // 2. 下载 + 生成(裸 fetch 失败 → browser TLS 栈兜底)
    log?.(`动态字体映射生成中(字体随会话轮换, 首见 URL): ${fontUrl.slice(-40)} …`)
    let fontPath: string
    try {
      fontPath = await downloadFont(fontUrl)
    } catch (e) {
      log?.(`裸 fetch 字体下载失败, browser 兜底: ${e instanceof Error ? e.message.slice(0, 80) : String(e).slice(0, 80)}`)
      fontPath = await downloadFontViaBrowser(fontUrl)
    }
    const outJson = mapPathFor(fontUrl)
    await runGenerator(fontPath, outJson)
    m = loadMapFromDisk(fontUrl)
    if (!m) throw new Error('生成器执行完毕但映射表缺失/为空')
    log?.(`动态字体映射表生成完成: ${m.size}条`)
    memCache.set(fontUrl, m)
    return m
  })()

  inflight.set(fontUrl, task)
  try {
    return await task
  } finally {
    inflight.delete(fontUrl)
  }
}

/** 测试/诊断用: 内存缓存状态 */
export function fontMapCacheInfo(): { urls: number; entries: Array<{ url: string; size: number }> } {
  return {
    urls: memCache.size,
    entries: [...memCache.entries()].map(([url, m]) => ({ url, size: m.size })),
  }
}
