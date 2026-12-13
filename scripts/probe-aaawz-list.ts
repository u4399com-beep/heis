#!/usr/bin/env bun
// aaawz 采集候选探查: api-list 各页书籍 → 过滤 DB 已有 → 输出候选(tid/章节数/封面)
import LZString from 'lz-string'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const BASE = 'https://www.aaawz.cc'
const HEADERS = { 'User-Agent': UA, Referer: BASE + '/' }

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

async function apiJson(url: string): Promise<Record<string, unknown> | unknown[]> {
  let raw = ''
  let lastErr: unknown = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      raw = (await res.text()).trim()
      lastErr = null
      break
    } catch (e) {
      lastErr = e
      if (attempt < 3) await new Promise((r) => setTimeout(r, 800 * attempt + Math.random() * 500))
    }
  }
  if (!raw) raw = (await browserFetchText(url)).trim()
  const decoded = LZString.decompressFromBase64(raw) || raw
  let j: unknown
  try {
    j = JSON.parse(decoded)
    if (typeof j === 'string') j = JSON.parse(LZString.decompressFromBase64(j) || j)
    return j as Record<string, unknown> | unknown[]
  } catch {
    throw new Error(`JSON 解码失败: ${url}`)
  }
}

async function main() {
  const pages = process.argv[2] ? parseInt(process.argv[2]) : 3
  const all: Array<Record<string, unknown>> = []
  for (let p = 1; p <= pages; p++) {
    const list = (await apiJson(`${BASE}/api-list-${p}`)) as unknown[]
    if (Array.isArray(list)) all.push(...(list as Array<Record<string, unknown>>))
    console.log(`api-list-${p}: ${list.length} 本`)
  }
  for (const it of all) {
    const tid = String(it.tid)
    const name = String(it.articlename ?? '')
    const author = String(it.author ?? '')
    const img = String(it.imgurl ?? '')
    const chapters = String(it.chapters ?? '')
    const siteid = String(it.siteid ?? '')
    console.log(`tid=${tid} siteid=${siteid} | ${name} | ${author} | 章节:${chapters} | img:${img ? '有' : '无'}`)
  }
  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
