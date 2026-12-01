// ============================================================
// 手动种子入口 — 复用 src/lib/ensure-seeded.ts 的 ensureSeeded()
// 用法: bun run scripts/seed.ts
// (服务启动时也会自动调用 ensureSeeded, 此脚本用于手动重置/补种)
// ============================================================
import { ensureSeeded } from '../src/lib/ensure-seeded'
import { db } from '../src/lib/db'

async function main() {
  console.log('== 开始默认种子数据 ==')
  await ensureSeeded()
  // 汇报当前状态
  const [sites, rules, tasks, books, cats, chapters] = await Promise.all([
    db.site.count(),
    db.rule.count(),
    db.task.count(),
    db.book.count(),
    db.category.count(),
    db.chapter.count(),
  ])
  console.log(`== 种子数据完成: sites=${sites} rules=${rules} tasks=${tasks} books=${books} cats=${cats} chapters=${chapters} ==`)
  await db.$disconnect()
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
