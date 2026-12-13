#!/usr/bin/env bun
// 探查 aaawz.cc 当前 API 结构与数据质量 —— 完善规则前的侦察:
//   1. api-list: 分页格式(page 参数如何拼), articlename 是否字体码, 翻页尽头行为
//   2. api-info: lastchapter/articlename/intro 编码状态(决定 book 段是否需 fontMap)
//   3. api-chapterlist: chapters 结构(有无卷 volume), font.url 会话稳定性
//   4. api-chapter: content/font 结构
import LZString from 'lz-string'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const BASE = 'https://www.aaawz.cc'

async function apiJson(url: string, tries = 3): Promise<unknown> {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: BASE + '/', Accept: '*/*' }, signal: AbortSignal.timeout(20000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      // lz-string 压缩响应: 直接 JSON.parse 失败时尝试解压
      try { return JSON.parse(text) } catch {
        const dec = LZString.decompressFromBase64(text.trim())
        if (dec) return JSON.parse(dec)
        // 尝试 utf8 base64
        try { return JSON.parse(Buffer.from(text.trim(), 'base64').toString('utf8')) } catch { /* ignore */ }
        throw new Error('不可解码响应(前80字节): ' + JSON.stringify(text.slice(0, 80)))
      }
    } catch (e) {
      if (i === tries) throw e
      await new Promise((r) => setTimeout(r, 1000 * i))
    }
  }
}

async function main() {
  // 1. api-list 第1页
  const list1 = (await apiJson(`${BASE}/api-list-1?format=g2`)) as Array<Record<string, unknown>> | Record<string, unknown>
  const arr1 = Array.isArray(list1) ? list1 : (list1 as any)?.list || []
  console.log('=== api-list-1 ===')
  console.log('类型:', Array.isArray(list1) ? `数组(${arr1.length}条)` : Object.keys(list1 as object))
  if (arr1.length) {
    console.log('首条:', JSON.stringify(arr1[0]).slice(0, 400))
    console.log('全部键:', Object.keys(arr1[0]).join(','))
  }
  // 2. api-list 第2页/第0页/负页 —— 探分页边界
  for (const p of [2, 30, 999]) {
    try {
      const l = (await apiJson(`${BASE}/api-list-${p}?format=g2`)) as Array<Record<string, unknown>> | Record<string, unknown>
      const a = Array.isArray(l) ? l : (l as any)?.list || []
      console.log(`api-list-${p}: ${a.length}条`)
    } catch (e) { console.log(`api-list-${p}: 失败 ${(e as Error).message.slice(0, 80)}`) }
  }

  // 3. 取首本书 tid → api-info
  const tid = String((arr1[0] as any)?.tid || '')
  const siteid = String((arr1[0] as any)?.siteid || '17')
  if (tid) {
    const info = (await apiJson(`${BASE}/api-info-${tid}-${siteid}?format=g2`)) as Record<string, unknown>
    console.log('\n=== api-info ===')
    console.log('全部键:', Object.keys(info).join(','))
    for (const k of ['articlename', 'author', 'intro', 'lastchapter', 'imgurl', 'catalog', 'full', 'status', 'tags', 'update']) {
      if (k in info) console.log(`  ${k}:`, String(info[k]).slice(0, 120))
    }
    // 4. api-chapterlist
    const cl = (await apiJson(`${BASE}/api-chapterlist-${tid}-${siteid}?format=g2`)) as Record<string, unknown>
    console.log('\n=== api-chapterlist ===')
    console.log('全部键:', Object.keys(cl).join(','))
    const font = (cl as any).font
    console.log('font:', JSON.stringify(font))
    const chaps = ((cl as any).chapters || []) as Array<Record<string, unknown>>
    console.log('chapters:', chaps.length, '条; 首条:', JSON.stringify(chaps[0]).slice(0, 300))
    console.log('卷字段检查:', chaps.slice(0, 5).map((c) => Object.keys(c).join('|')).join(' / '))
    // 5. api-chapter 首章
    if (chaps.length) {
      const cid = String(chaps[0].cid ?? chaps[0].chapterid ?? '')
      const ch = (await apiJson(`${BASE}/api-chapter-${tid}-${siteid}-${cid}?format=g2`)) as Record<string, unknown>
      console.log('\n=== api-chapter ===')
      console.log('全部键:', Object.keys(ch).join(','))
      console.log('font:', JSON.stringify((ch as any).font))
      const raw = String((ch as any).content || '')
      const dec = LZString.decompressFromBase64(raw)
      console.log('content 原始长:', raw.length, '解压长:', dec?.length ?? 'FAIL')
      if (dec) console.log('content 前100:', dec.slice(0, 100))
      else {
        // content 可能非 lz-string 而是已明文
        console.log('content 前100(原样):', raw.slice(0, 100))
      }
    }
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error('FAIL:', e); process.exit(1) })
