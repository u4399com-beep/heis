#!/usr/bin/env bun
// aaawz 配额窗口探针: 轮询 api-info 直到返回真实数据(连续2次), 立即触发采集任务
// 用法: bun scripts/aaawz-auto-trigger.ts [taskId]
import { db } from '../src/lib/db'

const TASK_ID = process.argv[2] || ''
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
const URL_PROBE = 'https://www.aaawz.cc/api-info-78977-21?format=g2'
const MAX_MINUTES = 25

async function probe(): Promise<'data' | 'error' | 'net'> {
  try {
    const res = await fetch(URL_PROBE, {
      headers: { 'User-Agent': UA, Referer: 'https://www.aaawz.cc/' },
      signal: AbortSignal.timeout(20000),
    })
    const t = (await res.text()).trim()
    if (t.length > 300 && !t.startsWith('{')) return 'data'
    if (t.startsWith('{') && t.includes('error')) return 'error'
    return t.length > 300 ? 'data' : 'error'
  } catch {
    return 'net'
  }
}

async function main() {
  if (!TASK_ID) {
    const t = await db.task.findFirst({ where: { name: { contains: 'aaawz' } }, orderBy: { createdAt: 'desc' } })
    if (!t) { console.error('未找到 aaawz 任务'); process.exit(1) }
    console.log('目标任务:', t.id, t.name)
    process.exit(0)
  }
  const deadline = Date.now() + MAX_MINUTES * 60_000
  let dataStreak = 0
  while (Date.now() < deadline) {
    const r = await probe()
    const ts = new Date().toISOString().slice(11, 19)
    if (r === 'data') {
      dataStreak++
      console.log(`[${ts}] DATA (${dataStreak}/2)`)
      if (dataStreak >= 2) {
        console.log('数据窗口确认, 触发任务:', TASK_ID)
        const res = await fetch(`http://localhost:3000/api/admin/tasks/${TASK_ID}/control`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"start"}',
        })
        console.log('control:', await res.text())
        process.exit(0)
      }
    } else {
      if (dataStreak > 0) console.log(`[${ts}] 窗口关闭(${r}), 重置`)
      dataStreak = 0
      console.log(`[${ts}] ${r}`)
    }
    await new Promise((r2) => setTimeout(r2, 45_000))
  }
  console.log('超时未等到数据窗口')
  process.exit(1)
}

main().finally(() => db.$disconnect())
