// ============================================================
// Next.js instrumentation hook — 服务启动时执行一次
// 空库自动写入默认站点/规则/任务/演示书籍, 实现"开箱即用"
// 仅 Node runtime 运行 (register 在 server 启动时触发, 不在 edge/build)
// ============================================================
export async function register() {
  // 仅在 Node.js runtime 运行 (next start / next dev 服务进程)
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { ensureSeeded } = await import('./lib/ensure-seeded')
    // 不 await: 种子写库不阻断 HTTP 服务就绪; 幂等, 失败不致命
    void ensureSeeded()
  }
}

// ============================================================
// 服务端错误落盘: 生产环境无终端可看, 500 只有状态码没有堆栈。
// 写入 data/logs/server-errors.log(随 data 软链持久化)。刻意不放
// data/covers/ —— 封面公开接口按文件名白名单读 covers 目录, 日志
// 落那里等于公开堆栈。尽力而为: 失败静默, 不影响原错误处理。
// ============================================================
type ErrRequestInfo = { path?: string; method?: string } | undefined

export async function onRequestError(
  err: unknown,
  request: ErrRequestInfo,
  _context: unknown,
) {
  try {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return
    const fs = await import('fs')
    const path = await import('path')
    const dir = path.join(process.cwd(), 'data', 'logs')
    try {
      await fs.promises.mkdir(dir, { recursive: true })
    } catch { /* 已存在或不可写 */ }
    const stack =
      err instanceof Error ? (err.stack || err.message) : String(err)
    const line =
      `\n=== ${new Date().toISOString()} ${request?.method || 'GET'} ${request?.path || '/'}\n` +
      `${stack}\n`
    await fs.promises.appendFile(path.join(dir, 'server-errors.log'), line, 'utf8')
  } catch { /* 尽力而为 */ }
}
