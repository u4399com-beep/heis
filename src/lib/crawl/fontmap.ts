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
//      bbox 归一化精确轮廓 51.6% + 结构签名唯一候选 45.8% + 多字体
//      位图投票 2.6%, 全部参照 Noto Sans/Serif + WQY 三字体)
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
    // 2. 下载 + 生成
    log?.(`动态字体映射生成中(字体随会话轮换, 首见 URL): ${fontUrl.slice(-40)} …`)
    const fontPath = await downloadFont(fontUrl)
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
