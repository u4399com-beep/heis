#!/usr/bin/env bun
// 存量封面清理 — 把 cover 指向 "暂无封面"占位图 / 本地已缺失文件 的书回填 cover=''
// (图文区查询层 cover not '' 随即过滤; 配合 runner.ts 采集侧占位图识别, 新数据不再产生)
// 用法: bun scripts/clean-placeholder-covers.ts [--dry-run]
//   --dry-run  只扫描报告, 不写库不删文件
import { promises as fs } from 'fs'
import path from 'path'
import { db } from '../src/lib/db'
import { checkCoverFile } from '../src/lib/crawl/cover-guard'
import { COVERS_DIR } from '../src/lib/crawl/storage'

const dryRun = process.argv.includes('--dry-run')

async function main() {
  const books = await db.book.findMany({
    where: { cover: { not: '' } },
    select: { id: true, name: true, cover: true },
  })
  console.log(`扫描带封面书 ${books.length} 本 (dry-run=${dryRun})`)

  let kept = 0
  let external = 0
  let missing = 0
  let placeholder = 0
  let deletedFiles = 0

  for (const b of books) {
    const c = b.cover.trim()
    // 外链封面本地无法校验存在性, 交由前端 <img> onError 回退兜底
    if (/^https?:\/\//i.test(c)) {
      external++
      continue
    }
    const verdict = await checkCoverFile(c)
    if (verdict === 'ok') {
      kept++
      continue
    }
    if (verdict === 'missing') missing++
    else placeholder++
    if (dryRun) {
      console.log(`  [${verdict}] 《${b.name}》 cover=${c}`)
      continue
    }
    await db.book.update({ where: { id: b.id }, data: { cover: '' } })
    if (verdict === 'placeholder') {
      // 占位图文件不再被引用, 顺手删除(文件名按书独立 book_ts_rand, 无共享)
      try {
        await fs.rm(path.join(COVERS_DIR, path.basename(c)), { force: true })
        deletedFiles++
      } catch { /* ignore */ }
    }
    console.log(`  [清理:${verdict}] 《${b.name}》 cover=${c} → ''`)
  }

  console.log('---------- 结果 ----------')
  console.log(`有效封面: ${kept}`)
  console.log(`外链封面(跳过校验): ${external}`)
  console.log(`文件缺失回填空: ${missing}`)
  console.log(`占位图回填空: ${placeholder} (删除占位文件 ${deletedFiles} 个)`)
  if (!dryRun) console.log(`DB 已更新; 前台图文区(cover not '' 过滤)随即生效`)
}

main()
  .catch((e) => {
    console.error('清理失败:', e)
    process.exit(1)
  })
  .finally(() => db.$disconnect().catch(() => {}))
