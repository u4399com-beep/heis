#!/usr/bin/env bun
// ijjxsxzw.com 主题模版结构抓取: 抓取首页/分类页/书籍页/阅读页 HTML + 内联CSS + 外链CSS,
// 并截图, 用于 1:1 主题克隆复刻
import { promises as fs } from 'fs'
import path from 'path'

const TARGET = 'https://www.ijjxsxzw.com/'
const OUT_DIR = path.join(process.cwd(), 'scripts', 'ijjxsxzw-snapshot')

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true })
  const { chromium } = await import('playwright')
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const ctx = await b.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1440, height: 900 },
  })

  const pages = [
    { name: 'home', url: TARGET },
    { name: 'category', url: TARGET + 'modules/article/articlelist.php' },
    { name: 'category-all', url: TARGET + 'modules/article/articlelist.php?page=1' },
  ]

  for (const { name, url } of pages) {
    try {
      const p = await ctx.newPage()
      await p.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
      await p.waitForTimeout(2000)
      const html = await p.content()
      await fs.writeFile(path.join(OUT_DIR, `${name}.html`), html)
      await p.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage: true })
      // 抽取外链 CSS
      const cssLinks = await p.evaluate(() => {
        return [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => (l as HTMLLinkElement).href)
      })
      console.log(`[${name}] HTML=${html.length}字节 CSS外链=${cssLinks.length} 截图已存`)
      for (let i = 0; i < cssLinks.length; i++) {
        try {
          const cssRes = await ctx.request.get(cssLinks[i])
          const cssText = await cssRes.text()
          await fs.writeFile(path.join(OUT_DIR, `${name}_css${i}.css`), cssText)
          console.log(`  CSS[${i}]: ${cssLinks[i].slice(-60)} → ${cssText.length}字节`)
        } catch (e) {
          console.log(`  CSS[${i}] 抓取失败: ${String(e).slice(0, 80)}`)
        }
      }
      // 抽取首屏可见的结构摘要(标题/导航/区块)
      const structure = await p.evaluate(() => {
        const nav = [...document.querySelectorAll('nav, .nav, .header, .head, #header, .menu, .navbar')].map((e) => ({
          tag: e.tagName.toLowerCase(), cls: e.className?.toString().slice(0, 60), text: (e.textContent || '').slice(0, 100).replace(/\s+/g, ' ')
        }))
        const sections = [...document.querySelectorAll('section, .section, .block, .box, .main, .content, #main, .wrap, .container')].slice(0, 20).map((e) => ({
          tag: e.tagName.toLowerCase(), cls: e.className?.toString().slice(0, 80), id: e.id,
          text: (e.textContent || '').slice(0, 80).replace(/\s+/g, ' ')
        }))
        const title = document.title
        const bodyBg = getComputedStyle(document.body).backgroundColor
        const bodyFont = getComputedStyle(document.body).fontFamily
        return { title, bodyBg, bodyFont, nav: nav.slice(0, 8), sections }
      })
      await fs.writeFile(path.join(OUT_DIR, `${name}_structure.json`), JSON.stringify(structure, null, 2))
      console.log(`  结构: title="${structure.title}" bodyBg=${structure.bodyBg} font=${structure.bodyFont.slice(0, 50)}`)
      console.log(`  导航区块: ${structure.nav.length} 主区块: ${structure.sections.length}`)
      await p.close()
    } catch (e) {
      console.log(`[${name}] 抓取失败: ${String(e).slice(0, 120)}`)
    }
  }

  // 抓取内联 <style> 标签汇总(首页)
  try {
    const p = await ctx.newPage()
    await p.goto(TARGET, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
    const inlineStyles = await p.evaluate(() => {
      return [...document.querySelectorAll('style')].map((s, i) => `/* === style#${i} === */\n${s.textContent || ''}`).join('\n\n')
    })
    await fs.writeFile(path.join(OUT_DIR, 'home_inline_styles.css'), inlineStyles)
    console.log(`内联<style>: ${inlineStyles.length}字节`)

    // 抓取首个书籍详情链接, 顺带抓书籍页+阅读页结构
    const bookLinks = await p.evaluate(() => {
      return [...document.querySelectorAll('a[href*="articleinfo"], a[href*="book"], a[href*="article"]')].slice(0, 5).map((a) => (a as HTMLAnchorElement).href)
    })
    if (bookLinks.length > 0) {
      const bookUrl = bookLinks[0]
      await p.goto(bookUrl, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
      await p.waitForTimeout(1500)
      const bookHtml = await p.content()
      await fs.writeFile(path.join(OUT_DIR, 'book.html'), bookHtml)
      await p.screenshot({ path: path.join(OUT_DIR, 'book.png'), fullPage: true })
      console.log(`[book] ${bookUrl} HTML=${bookHtml.length}字节`)
      // 找章节阅读链接
      const chapterLinks = await p.evaluate(() => {
        return [...document.querySelectorAll('a[href*="chapter"], a[href*="read"]')].slice(0, 3).map((a) => (a as HTMLAnchorElement).href)
      })
      if (chapterLinks.length > 0) {
        await p.goto(chapterLinks[0], { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {})
        await p.waitForTimeout(1500)
        const chHtml = await p.content()
        await fs.writeFile(path.join(OUT_DIR, 'read.html'), chHtml)
        await p.screenshot({ path: path.join(OUT_DIR, 'read.png'), fullPage: true })
        console.log(`[read] ${chapterLinks[0]} HTML=${chHtml.length}字节`)
      }
    }
    await p.close()
  } catch (e) {
    console.log('内联样式/书籍页抓取失败:', String(e).slice(0, 120))
  }

  await b.close()
  console.log(`\n快照已存至: ${OUT_DIR}`)
  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
