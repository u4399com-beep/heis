#!/usr/bin/env bun
// 组装久久小说下载网(www.ijjxsxzw.com)独立主题样式表 —— 从真实站点快照生成
// 快照来源: scripts/capture-ijjxsxzw.ts → scripts/ijjxsxzw-snapshot/
//
// 产物(public/):
//   ijj.css          基础: style.css + Common.css + fenshop/frames.css —— 所有非正文页共享
//   ijj-home.css     首页: home.css + home-hot-periods.css + booklist.css + 首页内联 <style>
//   ijj-book.css     书籍页: publisher.css + user_review_frames.css + 书籍页内联
//   ijj-category.css 分类页: 分类页内联
//   ijj-search.css   搜索结果页: search.css + 搜索页内联(不含弹窗 message.css)
//   ijj-reader.css   目录页(/read/{id}/): 目录页内联
//   ijj-read.css     正文页: read.css + 正文页内联(源站正文页仅加载 read.css, 独立设计)
//   ijj/yecha/*, ijj/skin/css/ico.png  样式表引用的图片资源(本地化, 不外链源站)
//
// 级联口径与源站逐页一致: 每个页面只加载「基础 + 本页专属」, 页间专属规则互不覆盖
// (源站各页的 <style> 仅在本页生效, 全量拼接会让如 search.css 的规则污染首页)。
// 运行: bun run scripts/build-ijj-css.ts   (需先运行 capture-ijjxsxzw.ts 并抓取 frames.css)
import { promises as fs } from 'fs'
import path from 'path'

const SNAP = path.join(process.cwd(), 'scripts', 'ijjxsxzw-snapshot')
const PUB = path.join(process.cwd(), 'public')
const OUT_DIR = path.join(PUB, 'ijj')

async function read(rel: string): Promise<string> {
  return fs.readFile(path.join(SNAP, rel), 'utf8')
}
/** 去掉抓取脚本在首行写入的 /* source: ... *​/ 标记 */
function stripMarker(css: string): string {
  return css.replace(/^\/\* source: [^\n]*\*\/\n/, '')
}
function banner(title: string, src: string[]): string {
  return `\n/* ==================== ${title} ====================\n/* 源: ${src.join(' | ')} (www.ijjxsxzw.com 实测原文) */\n`
}
/** Common.css 相对图片引用(yecha 目录) → 本地 /ijj/yecha/ */
function rewriteCommon(css: string): string {
  return css
    .replace(/url\(['"]?\.\/([A-Za-z0-9_.-]+)['"]?\)/g, "url('/ijj/yecha/$1')")
    .replace(/url\(['"]?([A-Za-z0-9_.-]+\.(?:png|gif|jpg|jpeg|webp|svg))['"]?\)/g, "url('/ijj/yecha/$1')")
}
function rewriteSearch(css: string): string {
  return css.replace(/url\(['"]?\/skin\/css\/ico\.png['"]?\)/g, "url('/ijj/skin/css/ico.png')")
}
const dropImport = (css: string) => css.replace(/^\s*@import\s+url\([^)]*\);\s*$/gm, '')

async function write(name: string, body: string): Promise<void> {
  await fs.writeFile(path.join(PUB, name), body)
  console.log(`  ${name.padEnd(18)} ${(body.length / 1024).toFixed(1).padStart(6)} KB`)
}

async function main() {
  // 资源目录
  await fs.mkdir(path.join(OUT_DIR, 'yecha'), { recursive: true })
  await fs.mkdir(path.join(OUT_DIR, 'skin', 'css'), { recursive: true })

  // ---------- 基础 ----------
  await write('ijj.css',
    banner('久久小说下载网 基础样式', ['skin/yellow/style.css', 'yecha/Common.css', 'e/member/fenshop/frames.css']) +
    stripMarker(await read('home/home_css0_style.css')) +
    banner('Common.css', ['yecha/Common.css']) +
    rewriteCommon(stripMarker(await read('home/home_css1_Common.css'))) +
    banner('frames.css', ['e/member/fenshop/frames.css']) +
    await read('book/frames.css'))

  // ---------- 首页 ----------
  await write('ijj-home.css',
    banner('首页专属', ['skin/yellow/home.css', 'home-hot-periods.css', 'booklist.css', '首页 <style>']) +
    stripMarker(await read('home/home_css2_home.css')) +
    stripMarker(await read('home/home_css3_home-hot-periods.css')) +
    stripMarker(await read('home/home_css4_booklist.css')) +
    banner('首页内联 <style>', ['home.html']) +
    (await read('home/home_inline.css')))

  // ---------- 书籍页 ----------
  await write('ijj-book.css',
    banner('书籍页专属', ['publisher.css', 'user_review_frames.css', '书籍页 <style>']) +
    dropImport(stripMarker(await read('book/book_css2_publisher.css'))) +
    dropImport(stripMarker(await read('book/book_css3_user_review_frames.css'))) +
    banner('书籍页内联 <style>', ['txt/{id}.html']) +
    (await read('book/book_inline.css')))

  // ---------- 分类页 ----------
  const catInline = await read('category/category_inline.css')
  const catInline2 = await read('category-p2/category-p2_inline.css').catch(() => '')
  await write('ijj-category.css',
    banner('分类页专属', ['txt/{slug}/ 分类页 <style>', 'txt/listinfo-*.html 翻页 <style>']) +
    catInline +
    (catInline2 && catInline2 !== catInline ? '\n/* ---- 翻页页内联 ---- */\n' + catInline2 : ''))

  // ---------- 搜索结果页 ----------
  // 注意: search_css0_message.css(帝国CMS 弹窗样式)不在搜索页的静态 <link> 里 —— 它是抓取失败时
  // 「您来自的链接不存在」错误页的按需样式, 其 .layout{position:fixed} 会把 main.layout 定位搞坏,
  // 严禁并入(2026-12 实测踩坑)。搜索页静态链接仅 style.css/Common.css/search.css。
  await write('ijj-search.css',
    banner('搜索结果页专属', ['search.css', '搜索页 <style>']) +
    rewriteSearch(stripMarker(await read('search/search_css2_search.css'))) +
    banner('搜索页内联 <style>', ['search/result-*.html']) +
    (await read('search/search_inline.css')))

  // ---------- 目录页 ----------
  await write('ijj-reader.css',
    banner('目录页专属(/read/{id}/)', ['read/{id}/ 页 <style>']) +
    (await read('reader/reader_inline.css')))

  // ---------- 正文页(独立设计, 仅 read.css) ----------
  await write('ijj-read.css',
    banner('正文页(www.ijjxsxzw.com/read/{id}/{cid}.html 独立设计)', ['skin/.../read.css', '正文页 <style>']) +
    stripMarker(await read('chapter/chapter_css0_read.css')) +
    banner('正文页内联 <style>', ['read/{id}/{cid}.html']) +
    (await read('chapter/chapter_inline.css')))

  // ---------- 图片资源(样式表引用, 本地化) ----------
  const assets = [
    ['yecha', ['loginbox.png', 'face.png', 'down.gif', 'success.png', 'info.png', 'error.png', 'tipsy.gif', 'indicator.gif']],
    ['skin/css', ['ico.png']],
  ] as const
  for (const [dir, files] of assets) {
    for (const f of files) {
      const dst = path.join(OUT_DIR, dir, f)
      try {
        await fs.access(dst)
        continue // 已存在(下载一次即可)
      } catch { /* 需下载 */ }
      try {
        const res = await fetch(`https://www.ijjxsxzw.com/${dir}/${f}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        await fs.writeFile(dst, Buffer.from(await res.arrayBuffer()))
        console.log(`  asset ijj/${dir}/${f}`)
      } catch (e) {
        console.log(`  asset FAIL ijj/${dir}/${f}: ${String(e).slice(0, 60)}`)
      }
    }
  }
  console.log('done')
}

main().catch((e) => { console.error(e); process.exit(1) })
