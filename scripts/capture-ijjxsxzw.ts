#!/usr/bin/env bun
// 久久小说下载网(www.ijjxsxzw.com) 全页面类型快照抓取 —— 用于 1:1 主题复刻
// 每类页面落盘: page.html / inline.css(<style> 块) / css_N_<name>(外链 CSS 原文) /
//   computed.json(按 class 去重的关键计算样式) / outline.txt(带 class 的 DOM 大纲) /
//   desktop.png(1440 全页) / mobile.png(390 移动 UA 全页)
// 页面: home / category(分类页) / category-p2(分类翻页) / book(书籍详情) /
//       reader(目录页) / chapter(正文页) / search(站内搜索结果)
import { promises as fs, existsSync } from 'fs'
import path from 'path'

const TARGET = 'https://www.ijjxsxzw.com'
const OUT = path.join(process.cwd(), 'scripts', 'ijjxsxzw-snapshot')
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

// playwright 1.62 期望 revision 1234, 本机缓存仅有 1200 → 显式指定二进制
const CHROME = [
  '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome',
  '/home/z/.cache/ms-playwright/chromium_headless_shell-1200/chrome-headless-shell-linux64/chrome-headless-shell',
].find((p) => existsSync(p))

const PROPS = [
  'display', 'position', 'width', 'height', 'max-width', 'min-height',
  'font-family', 'font-size', 'font-weight', 'line-height', 'color',
  'background-color', 'background-image', 'border', 'border-radius',
  'padding', 'margin', 'box-shadow', 'gap', 'grid-template-columns', 'flex',
  'text-align', 'white-space', 'overflow', 'letter-spacing', 'text-decoration-line',
] as const

async function launch(ua: string, viewport: { width: number; height: number }) {
  const { chromium } = await import('playwright')
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'], executablePath: CHROME })
  const ctx = await b.newContext({ userAgent: ua, viewport, deviceScaleFactor: 1, locale: 'zh-CN' })
  return { b, ctx }
}

async function snapshot(page: any, dir: string, tag: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  await page.waitForTimeout(1500)
  // 关闭可能的遮罩/弹层(签到浮层等), 仅用于截图与大纲更接近真实页面
  const html: string = await page.content()
  await fs.writeFile(path.join(dir, `${tag}.html`), html)

  // 内联 <style>
  const inline: string = await page.evaluate(() =>
    [...document.querySelectorAll('style')].map((s, i) => `/* ==== style#${i}${s.id ? '#' + s.id : ''} ==== */\n${s.textContent || ''}`).join('\n\n'),
  )
  await fs.writeFile(path.join(dir, `${tag}_inline.css`), inline)

  // 外链 CSS(原样保存)
  const links: string[] = await page.evaluate(() =>
    [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => (l as HTMLLinkElement).href),
  )
  for (let i = 0; i < links.length; i++) {
    try {
      const res = await page.request.get(links[i])
      const css = await res.text()
      const name = new URL(links[i]).pathname.split('/').pop() || `c${i}.css`
      await fs.writeFile(path.join(dir, `${tag}_css${i}_${name}`), `/* source: ${links[i]} */\n${css}`)
    } catch (e) {
      await fs.writeFile(path.join(dir, `${tag}_css${i}_FAILED.txt`), String(e))
    }
  }

  // DOM 大纲: 带 class/id 的元素(tag.class 链, 深度缩进) + 文本摘要
  const outline: string = await page.evaluate(() => {
    const lines: string[] = []
    let n = 0
    const walk = (el: Element, depth: number) => {
      if (n > 4000 || depth > 24) return
      const tag = el.tagName.toLowerCase()
      if (['script', 'noscript', 'svg', 'path', 'link', 'meta', 'style'].includes(tag)) return
      const cls = (el.getAttribute('class') || '').trim()
      const id = el.getAttribute('id')
      const own = [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => (c.textContent || '').trim()).filter(Boolean).join(' ').slice(0, 40)
      if (cls || id || own) {
        n++
        lines.push(`${'  '.repeat(depth)}${tag}${id ? '#' + id : ''}${cls ? '.' + cls.replace(/\s+/g, '.') : ''}${own ? ` »${own}` : ''}`)
      }
      ;[...el.children].forEach((c) => walk(c, depth + 1))
    }
    walk(document.body, 0)
    return lines.join('\n')
  })
  await fs.writeFile(path.join(dir, `${tag}_outline.txt`), outline)

  // 计算样式: 按 class 去重, 记录首例; 无 class 的关键容器(body/nav/header/footer/section/main)也记录
  const computed = await page.evaluate((props: string[]) => {
    const out: Record<string, Record<string, string>> = {}
    const pick = (key: string, el: Element) => {
      if (out[key]) return
      const cs = getComputedStyle(el)
      const o: Record<string, string> = {}
      for (const p of props) o[p] = cs.getPropertyValue(p)
      const r = el.getBoundingClientRect()
      o._w = String(Math.round(r.width)); o._h = String(Math.round(r.height))
      out[key] = o
    }
    for (const el of document.querySelectorAll('body, header, nav, footer, main, section')) pick(el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''), el)
    for (const el of document.querySelectorAll('[class]')) {
      for (const c of (el.getAttribute('class') || '').split(/\s+/).filter(Boolean)) pick('.' + c, el)
    }
    return out
  }, [...PROPS])
  await fs.writeFile(path.join(dir, `${tag}_computed.json`), JSON.stringify(computed, null, 1))

  await page.screenshot({ path: path.join(dir, `${tag}_desktop.png`), fullPage: true })
  console.log(`  [${tag}] html=${html.length}B inline=${inline.length}B css=${links.length} classes=${Object.keys(computed).length}`)
}

async function main() {
  await fs.mkdir(OUT, { recursive: true })
  const which = process.argv[2] || 'all'

  // ---------- 桌面端: 发现链接 + 抓取 ----------
  const { b, ctx } = await launch(DESKTOP_UA, { width: 1440, height: 900 })
  const page = await ctx.newPage()
  try {
    if (which === 'all' || which === 'home') {
      await page.goto(TARGET + '/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
      await snapshot(page, path.join(OUT, 'home'), 'home')
    }
    // 从首页取分类 slug 与一本有封面的书
    await page.goto(TARGET + '/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
    const catHref = await page.evaluate(() => (document.querySelector('.top-float-nav a[href*="/txt/"]:not([href$=".html"])') as HTMLAnchorElement | null)?.getAttribute('href') || '/txt/xuanhuan/')
    console.log('category href:', catHref)

    if (which === 'all' || which === 'category') {
      await page.goto(TARGET + catHref, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
      await snapshot(page, path.join(OUT, 'category'), 'category')
      // 翻页链接
      const page2 = await page.evaluate(() => {
        const a = [...document.querySelectorAll('a[href*="listinfo"]')].map((x) => (x as HTMLAnchorElement).getAttribute('href') || '').find((h) => /r_2\.html/.test(h))
        return a || null
      })
      console.log('category page2 href:', page2)
      if (page2) {
        await page.goto(TARGET + page2, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
        await snapshot(page, path.join(OUT, 'category-p2'), 'category-p2')
      }
    }

    if (which === 'all' || which === 'book' || which === 'reader' || which === 'chapter') {
      // 书籍: 分类页里带封面且章节量适中的第一本
      await page.goto(TARGET + catHref, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
      const bookHref = await page.evaluate(() => {
        const a = [...document.querySelectorAll('a[href^="/txt/"]')].find((x) => /\/txt\/\d+\.html$/.test((x as HTMLAnchorElement).getAttribute('href') || ''))
        return a ? (a as HTMLAnchorElement).getAttribute('href') : '/txt/73902.html'
      })
      console.log('book href:', bookHref)
      if (which === 'all' || which === 'book') {
        await page.goto(TARGET + bookHref, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
        await snapshot(page, path.join(OUT, 'book'), 'book')
      }
      const bid = (bookHref!.match(/\/txt\/(\d+)\.html/) || [])[1]
      if (bid) {
        if (which === 'all' || which === 'reader') {
          await page.goto(`${TARGET}/read/${bid}/`, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
          await snapshot(page, path.join(OUT, 'reader'), 'reader')
        }
        if (which === 'all' || which === 'chapter') {
          await page.goto(`${TARGET}/read/${bid}/1.html`, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
          await snapshot(page, path.join(OUT, 'chapter'), 'chapter')
        }
      }
    }

    if (which === 'all' || which === 'search') {
      // 站内搜索: 提交首页搜索表单
      await page.goto(TARGET + '/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
      try {
        const kw = page.locator('input[name="keyboard"], input[type="search"], .search input').first()
        await kw.fill('玄幻', { timeout: 8000 })
        await kw.press('Enter')
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
      } catch (e) {
        console.log('search submit failed, try GET:', String(e).slice(0, 80))
        await page.goto(`${TARGET}/e/search/index.php?keyboard=${encodeURIComponent('玄幻')}`, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {})
      }
      console.log('search url:', page.url())
      await snapshot(page, path.join(OUT, 'search'), 'search')
    }
  } finally {
    await b.close().catch(() => {})
  }

  // ---------- 移动端: 首页/书籍/正文 三类关键页截图 + 顶栏大纲 ----------
  const { b: mb, ctx: mctx } = await launch(MOBILE_UA, { width: 390, height: 844 })
  const mp = await mctx.newPage()
  try {
    const targets: Array<[string, string]> = [
      ['home', TARGET + '/'],
      ['book', TARGET + '/txt/73902.html'],
      ['chapter', TARGET + '/read/73902/1.html'],
    ]
    for (const [tag, url] of targets) {
      if (which !== 'all' && which !== tag) continue
      await mp.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
      await mp.waitForTimeout(1500)
      const dir = path.join(OUT, tag)
      await fs.mkdir(dir, { recursive: true })
      await mp.screenshot({ path: path.join(dir, `${tag}_mobile.png`), fullPage: true })
      if (tag === 'home') {
        const html = await mp.content()
        await fs.writeFile(path.join(dir, 'home_mobile.html'), html)
        // 移动导航面板展开态截图
        try {
          await mp.locator('.mobile-nav-tools, .nav-more-menu, .top-mobile-tools').first().click({ timeout: 4000 })
          await mp.waitForTimeout(800)
          await mp.screenshot({ path: path.join(dir, 'home_mobile_nav_open.png'), fullPage: false })
        } catch { /* 无可点元素 */ }
      }
      console.log(`  [${tag}] mobile screenshot ok`)
    }
  } finally {
    await mb.close().catch(() => {})
  }

  console.log('done:', OUT)
}

main().catch((e) => { console.error(e); process.exit(1) })
