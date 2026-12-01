import { db } from '../src/lib/db'
async function main() {
  const books = await db.book.findMany({ select: { id: true, name: true } })
  let dirty = 0, total = 0
  const patterns = new Map<string, number>()
  const samples: string[] = []
  for (const b of books) {
    const chs = await db.chapter.findMany({ where: { bookId: b.id, NOT: { content: null } }, select: { id:true, idx:true, content:true, createdAt:true } })
    for (const c of chs) {
      total++
      const content = c.content || ''
      // 提取尾部 100 字符里的残片
      const tail = content.slice(-100)
      const frags = tail.match(/https:\/\/\/book\/\d+\/\d+\.html|：。：m\.|：。手机/g)
      if (frags) {
        dirty++
        for (const f of frags) {
          const key = f.replace(/\d+/g, 'N')
          patterns.set(key, (patterns.get(key) || 0) + 1)
        }
        if (samples.length < 5) samples.push(`[${b.name} idx=${c.idx} created=${c.createdAt.toISOString()}] ${JSON.stringify(tail.slice(-60))}`)
      }
    }
  }
  console.log(`Total=${total} Dirty=${dirty}`)
  console.log('Patterns:', Object.fromEntries(patterns))
  samples.forEach(s => console.log('  ' + s))
  await db.$disconnect()
}
main().catch(e=>{console.error(e);process.exit(1)})
