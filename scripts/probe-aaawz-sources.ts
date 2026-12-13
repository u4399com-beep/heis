#!/usr/bin/env bun
// aaawz.cc 多数据源探查: 探测分类/排序/书库等独立列表入口的真实 API 地址
// 目标: 找出 siteid 子库之外, 是否存在分类列表/排行榜/完本/书籍类型等独立数据源
import LZString from 'lz-string'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const BASE = 'https://www.aaawz.cc'
const HEADERS = { 'User-Agent': UA, Referer: BASE + '/', Accept: '*/*' }

async function browserFetchText(url: string): Promise<string> {
  const { chromium } = await import('playwright')
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  try {
    const p = await b.newPage()
    await p.goto(new URL(url).origin + '/', { waitUntil: 'commit', timeout: 45000 })
    return await p.evaluate(async (u) => await (await fetch(u)).text(), url)
  } finally {
    await b.close().catch(() => {})
  }
}

async function rawFetch(url: string): Promise<string> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.text()).trim()
    } catch (e) {
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1000 * attempt + Math.random() * 500))
      else throw e
    }
  }
  return ''
}

async function apiJson(url: string): Promise<{ json: unknown; raw: string; via: string }> {
  let raw = ''
  let via = 'fetch'
  try {
    raw = await rawFetch(url)
  } catch {
    raw = await browserFetchText(url)
    via = 'browser'
  }
  if (!raw) return { json: null, raw: '', via }
  const decoded = LZString.decompressFromBase64(raw) || raw
  try {
    let j: unknown = JSON.parse(decoded)
    if (typeof j === 'string') j = JSON.parse(LZString.decompressFromBase64(j) || j)
    return { json: j, raw, via }
  } catch {
    return { json: null, raw: raw.slice(0, 200), via }
  }
}

function summarize(j: unknown): string {
  if (Array.isArray(j)) return `数组[${j.length}] 样本: ${JSON.stringify(j[0] || {}).slice(0, 200)}`
  if (j && typeof j === 'object') {
    const keys = Object.keys(j as object)
    const k = keys.slice(0, 12).join(',')
    return `对象{${k}} ${JSON.stringify(j).slice(0, 220)}`
  }
  return String(j).slice(0, 200)
}

async function main() {
  console.log('=== 1. 首页 SPA HTML 探查 (找分类导航/路由结构) ===')
  try {
    const html = await rawFetch(BASE + '/')
    // 提取所有 hash 路由链接与分类关键词
    const hashLinks = [...html.matchAll(/#\/([a-zA-Z0-9_\/-]+)/g)].map((m) => m[1])
    const uniqRoutes = [...new Set(hashLinks)].slice(0, 40)
    console.log('hash路由:', uniqRoutes.join(', ') || '(无)')
    // 提取 JS bundle 路径
    const jsFiles = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]).slice(0, 8)
    console.log('JS bundles:', jsFiles.join(', '))
  } catch (e) {
    console.log('首页探查失败:', String(e).slice(0, 100))
  }

  console.log('\n=== 2. api-list 站点子库(siteid)分布统计 ===')
  const siteidMap = new Map<string, number>()
  const catNames = new Map<string, string>()
  for (let p = 1; p <= 3; p++) {
    const { json } = await apiJson(`${BASE}/api-list-${p}`)
    if (Array.isArray(json)) {
      for (const it of json as Array<Record<string, unknown>>) {
        const sid = String(it.siteid ?? '')
        siteidMap.set(sid, (siteidMap.get(sid) || 0) + 1)
        const cn = String(it.sortname ?? it.category ?? it.classname ?? '').slice(0, 20)
        if (cn) catNames.set(sid, cn)
      }
      console.log(`api-list-${p}: ${json.length} 本`)
    } else {
      console.log(`api-list-${p}: 非数组`)
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  console.log('siteid 分布:')
  for (const [sid, cnt] of [...siteidMap.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  siteid=${sid} → ${cnt}本 ${catNames.get(sid) ? '(' + catNames.get(sid) + ')' : ''}`)
  }

  console.log('\n=== 3. 探测分类/排序独立列表 API 模式 ===')
  // 常见模式猜测
  const patterns = [
    'api-sort-{page}',
    'api-sort-1-{page}',
    'api-full-{page}',
    'api-wanben-{page}',
    'api-category-{page}',
    'api-class-{page}',
    'api-type-{page}',
    'api-channel-{page}',
    'api-list-1-{page}',  // 带 siteid?
    'api-list-all-{page}',
    'api-rank-{page}',
    'api-hot-{page}',
    'api-new-{page}',
    'api-finish-{page}',
    'api-over-{page}',
    'api-xuanhuan-{page}',
    'api-dushi-{page}',
    'api-nvsheng-{page}',
    'api-history-{page}',
    'api-game-{page}',
    'api-science-{page}',
    'api-suspense-{page}',
    'api-martial-{page}',
    'api-fantasy-{page}',
    'api-listsite-{siteid}-{page}',
  ]
  for (const pat of patterns) {
    const url = `${BASE}/api-${pat.includes('api-') ? pat.slice(4) : pat}`.replace('{page}', '1').replace('{siteid}', '17')
    const { json, via } = await apiJson(url)
    const ok = Array.isArray(json) ? json.length > 0 : (json && typeof json === 'object' && !('error' in (json as object)))
    if (ok) {
      console.log(`  ✓ ${pat} → ${summarize(json)} [${via}]`)
    } else {
      const errVal = (json as { error?: unknown })?.error
      if (errVal) {
        // 业务错误说明端点存在但参数不对
        console.log(`  ~ ${pat} → 业务错误"${String(errVal).slice(0, 30)}" (端点存在)`)
      }
    }
    await new Promise((r) => setTimeout(r, 1500))
  }

  console.log('\n=== 4. 探测 siteid 维度独立列表 ===')
  for (const sid of [...siteidMap.keys()].slice(0, 8)) {
    const patterns2 = [
      `api-list-${sid}-1`,
      `api-site-${sid}-1`,
      `api-sort-${sid}-1`,
    ]
    for (const p of patterns2) {
      const { json } = await apiJson(`${BASE}/${p}`)
      if (Array.isArray(json) && json.length > 0) {
        console.log(`  ✓ siteid=${sid} ${p} → 数组[${json.length}]`)
      }
      await new Promise((r) => setTimeout(r, 1200))
    }
  }

  console.log('\n=== 5. SPA JS bundle 内 API 路径枚举 ===')
  try {
    const html = await rawFetch(BASE + '/')
    const jsFiles = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1])
    if (jsFiles.length > 0) {
      const jsUrl = jsFiles[0].startsWith('http') ? jsFiles[0] : BASE + jsFiles[0]
      const js = await rawFetch(jsUrl)
      // 提取所有 api- 开头的路径片段
      const apiPaths = [...js.matchAll(/['"`](api-[a-z0-9-{}$]+)['"`]/g)].map((m) => m[1])
      const uniq = [...new Set(apiPaths)].slice(0, 60)
      console.log(`JS(${jsFiles[0]} ${js.length}字节) 内 api- 路径:`)
      for (const a of uniq) console.log(`  ${a}`)
      // 提取分类/排序关键词
      const sorts = [...js.matchAll(/['"`]([^'"`]{2,12})['"`]\s*[:=]\s*['"`]\d+['"`]/g)].map((m) => m[1]).slice(0, 20)
      if (sorts.length) console.log('疑似分类键:', [...new Set(sorts)].join(', '))
    }
  } catch (e) {
    console.log('JS bundle 探查失败:', String(e).slice(0, 100))
  }

  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
