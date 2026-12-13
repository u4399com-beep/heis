#!/usr/bin/env bun
// playwright 交互式搜索: 真实输入关键词+点击按钮, 捕获搜索 API 真实形态
import { chromium } from 'playwright'

async function main() {
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const page = await b.newPage({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' })
  const hits: string[] = []
  const bodies = new Map<string, string>()
  page.on('request', (r) => {
    const u = r.url()
    if (/aaawz\.cc\/api-/.test(u)) hits.push(`${r.method()} ${u}`)
  })
  page.on('response', async (r) => {
    const u = r.url()
    if (/aaawz\.cc\/api-/.test(u)) {
      try { bodies.set(u, (await r.text()).slice(0, 500)) } catch { /* ignore */ }
    }
  })

  await page.goto('https://www.aaawz.cc/#/search', { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
  await page.waitForTimeout(2500)

  // 探测搜索输入控件
  const inputs = await page.evaluate(() => [...document.querySelectorAll('input,textarea')].map((i) => ({ type: (i as HTMLInputElement).type, placeholder: (i as HTMLInputElement).placeholder, cls: i.className })))
  console.log('输入控件:', JSON.stringify(inputs))
  const buttons = await page.evaluate(() => [...document.querySelectorAll('button,[class*=search],[onclick]')].slice(0, 10).map((el) => ({ tag: el.tagName, cls: el.className, text: (el.textContent || '').trim().slice(0, 20) })))
  console.log('按钮:', JSON.stringify(buttons))

  // 输入关键词并回车/点击
  const kw = '十日终焉'
  const inp = page.locator('input').first()
  await inp.fill(kw).catch(() => {})
  await page.keyboard.press('Enter').catch(() => {})
  await page.waitForTimeout(4000)
  console.log('\n回车后请求:')
  for (const h of hits) console.log(' ', h)

  // 若回车没触发, 找带"搜索"字样的元素点击
  const before = hits.length
  const clicked = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button,div,span,a')]
    const el = els.find((e) => /^(搜索|搜 索|Search)$/i.test((e.textContent || '').trim()) && e.children.length <= 2)
    if (el) { (el as HTMLElement).click(); return el.tagName + '.' + el.className }
    return ''
  })
  if (clicked) {
    await page.waitForTimeout(4000)
    console.log(`点击[${clicked}]后请求:`)
    for (const h of hits.slice(before)) console.log(' ', h)
  }

  // 打印新请求的响应体(搜索 API 的数据结构)
  console.log('\n=== 请求响应体 ===')
  for (const [u, body] of bodies) {
    if (/search|so\?|keyword/i.test(u) || hits.some((h) => h.includes(u))) {
      console.log(`\n[${u}]\n${body}`)
    }
  }
  // 全部响应体兜底打印
  if (hits.length) {
    console.log('\n=== 全部捕获响应(截断) ===')
    for (const h of hits) {
      const u = h.split(' ')[1]
      console.log(`\n[${u}]\n${(bodies.get(u) || '').slice(0, 400)}`)
    }
  }

  await b.close()
}

main().then(() => process.exit(0)).catch((e) => { console.error('FAIL:', e); process.exit(1) })
