#!/usr/bin/env bun
// 探查 aaawz 搜索 API 与分类(sortid)映射 —— 补全规则 search 段 + category 字段
import LZString from 'lz-string'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const BASE = 'https://www.aaawz.cc'

async function tryUrl(url: string): Promise<{ ok: boolean; body: string; type: string }> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: BASE + '/', Accept: '*/*' }, signal: AbortSignal.timeout(15000) })
    let text = await res.text()
    const isLz = !text.trim().startsWith('{') && !text.trim().startsWith('[')
    if (isLz && text.length > 20) {
      const dec = LZString.decompressFromBase64(text.trim())
      if (dec) text = dec
    }
    return { ok: res.ok, body: text, type: res.headers.get('content-type') || '' }
  } catch (e) {
    return { ok: false, body: `ERR ${(e as Error).message.slice(0, 60)}`, type: '' }
  }
}

async function main() {
  // 1. SPA 首页 HTML: 找 JS bundle 引用
  const home = await tryUrl(BASE + '/')
  const jsMatches = [...home.body.matchAll(/src=["']([^"']+\.js)["']/gi)].map((m) => m[1])
  console.log('JS bundles:', jsMatches.slice(0, 6))

  // 2. 拉主 bundle 找 API 端点模式
  for (const jf of jsMatches.slice(0, 3)) {
    const url = jf.startsWith('http') ? jf : BASE + (jf.startsWith('/') ? jf : '/' + jf)
    const js = await tryUrl(url)
    if (!js.ok) continue
    // 找 api- 前缀端点
    const apis = [...new Set([...js.body.matchAll(/["'`](api-[a-zA-Z0-9\-{}_$]+)["'`]/g)].map((m) => m[1]))]
    if (apis.length) console.log(`\n[${jf}] API 端点:`, apis.slice(0, 30))
    // 找 sort/category 相关
    const sorts = [...new Set([...js.body.matchAll(/["'`]([^"'`]*sort[^"'`]*)["'`]/gi)].map((m) => m[1]))].slice(0, 15)
    if (sorts.length) console.log(`[${jf}] sort 相关:`, sorts)
    // 搜索路由
    const search = [...new Set([...js.body.matchAll(/["'`]([^"'`]*(?:search|so)[^"'`]*)["'`]/gi)].map((m) => m[1]))].slice(0, 12)
    if (search.length) console.log(`[${jf}] search 相关:`, search)
  }

  // 3. 直接试探常见端点形态
  const kw = '十日终焉'
  const candidates = [
    `${BASE}/api-search-${encodeURIComponent(kw)}-1?format=g2`,
    `${BASE}/api-search-${encodeURIComponent(kw)}?format=g2`,
    `${BASE}/api-search-${encodeURIComponent(kw)}-17-1?format=g2`,
    `${BASE}/api-so-${encodeURIComponent(kw)}-1?format=g2`,
    `${BASE}/api-sort?format=g2`,
    `${BASE}/api-sortlist?format=g2`,
    `${BASE}/api-catalog?format=g2`,
    `${BASE}/api-home?format=g2`,
  ]
  console.log('\n=== 端点试探 ===')
  for (const u of candidates) {
    const r = await tryUrl(u)
    const head = r.body.slice(0, 150).replace(/\s+/g, ' ')
    console.log(`${r.ok ? 'OK ' : 'ERR'} ${u.replace(BASE, '')} → ${r.ok ? head : r.body.slice(0, 80)}`)
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error('FAIL:', e); process.exit(1) })
