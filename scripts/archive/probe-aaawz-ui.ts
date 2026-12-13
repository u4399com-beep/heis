#!/usr/bin/env bun
// playwright 打开 aaawz 搜索页 + 分类页, 捕获真实 API 请求(search API 形态 + sortid 映射)
import { chromium } from 'playwright'

const KW = '十日终焉'

async function main() {
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const page = await b.newPage({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' })
  const hits: string[] = []
  page.on('request', (r) => {
    const u = r.url()
    if (/api-|\.php|search|sort/i.test(u) && !/\.(js|css|png|woff2?)(\?|$)/.test(u)) hits.push(`${r.method()} ${u}`)
  })
  page.on('response', async (r) => {
    const u = r.url()
    if (/api-.*search|api-.*so/i.test(u)) {
      try {
        const text = await r.text()
        console.log(`\n=== 搜索响应 ${u} (前600字) ===`)
        console.log(text.slice(0, 600))
      } catch { /* ignore */ }
    }
  })

  // 1. 搜索页(hash 路由 /search?keyword=)
  console.log('--- 搜索路由 ---')
  await page.goto(`https://www.aaawz.cc/#/search?keyword=${encodeURIComponent(KW)}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
  await page.waitForTimeout(4000)
  console.log('捕获请求:')
  for (const h of hits) console.log(' ', h)

  // 2. 首页找分类入口(sortid → 分类名)
  hits.length = 0
  console.log('\n--- 首页(分类导航) ---')
  await page.goto('https://www.aaawz.cc/', { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
  await page.waitForTimeout(3000)
  // 找页面上的分类链接
  const catLinks = await page.evaluate(() => {
    const out: string[] = []
    document.querySelectorAll('a').forEach((a) => {
      const href = a.getAttribute('href') || ''
      const t = (a.textContent || '').trim()
      if (href && t && (href.includes('sort') || href.includes('list') || href.includes('catalog')) && t.length <= 10) out.push(`${t} → ${href}`)
    })
    return out.slice(0, 30)
  })
  console.log('分类链接:', catLinks)
  console.log('首页请求:')
  for (const h of hits.slice(0, 20)) console.log(' ', h)

  // 3. 若有分类路由, 打开第一个看 API 形态
  const first = catLinks.find((c) => /#/.test(c))
  if (first) {
    const href = first.split('→ ')[1]
    hits.length = 0
    console.log(`\n--- 分类页 ${href} ---`)
    await page.goto('https://www.aaawz.cc' + href, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
    await page.waitForTimeout(3500)
    console.log('分类页请求:')
    for (const h of hits.slice(0, 20)) console.log(' ', h)
    // 捕获分类列表第一页响应体(找 sortid 与分类名对应关系)
  }

  await b.close()
}

main().then(() => process.exit(0)).catch((e) => { console.error('FAIL:', e); process.exit(1) })
