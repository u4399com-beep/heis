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
