// 读取(或惰性初始化)后台机器密钥 — Setting.admin_machine_key (64 hex)
// 用途: docker-entrypoint.sh 在启动 server / autofill 之前调用本脚本, 把机器密钥
//       export 成 ADMIN_MACHINE_KEY 传给 docker/autofill.mjs(经 x-admin-key 头免登录
//       调用管理 API); install.sh --import/--export-rules 亦经
//       `docker compose exec app node /app/docker/admin-key.mjs` 取同一密钥。
// 与 src/lib/auth.ts 的 getMachineKey() 共用同一 Setting 行(单一事实源):
//   谁先访问谁创建, 之后双方读到的都是同一把密钥(行存在即复用, 不覆盖)。
// 独立实现 Prisma 直读(不走 next), 因为调用时机在 server 启动前。
import { PrismaClient } from '@prisma/client'
import { randomBytes } from 'node:crypto'

const KEY = 'admin_machine_key'
const db = new PrismaClient()

try {
  const row = await db.setting.findUnique({ where: { key: KEY } })
  let value = row && /^[0-9a-f]{64}$/.test(row.value) ? row.value : null
  if (!value) {
    value = randomBytes(32).toString('hex')
    await db.setting.upsert({
      where: { key: KEY },
      update: { value },
      create: { key: KEY, value },
    })
  }
  console.log(value)
} finally {
  await db.$disconnect().catch(() => {})
}
