/** 外部代理配置 — 国外代理 / 国内代理统一管理
 *  环境变量:
 *    FOREIGN_PROXY_URL: 国外代理 URL (逗号分隔), 用于规则测试时覆盖默认
 *    PROXY_URL:         通用代理 URL (逗号分隔), 优先级低于 FOREIGN_PROXY_URL
 *
 *  使用场景: 用户"重新用国外代理探查规则" —— 沙箱出口 IP 对部分目标站点
 *  (qiushu / wuxiaworld / 日文/英文站等)存在地理限制或 TCP 拉黑, 配置
 *  FOREIGN_PROXY_URL 后, 规则测试与采集器自动按本配置填充 FetchConfig.proxyUrl
 *  (cfg 未显式指定代理时才填充, 已显式代理保留优先)。
 *
 *  支持矩阵详见 FetchConfig.proxyUrl 注释(bun fetch 仅 http/https; node 运行
 *  时 next dev 实测 fetch 静默忽略 proxy → 代理尝试走 curl 链 -x 全形态)。
 */
export function getForeignProxy(): string | undefined {
  return process.env.FOREIGN_PROXY_URL || process.env.PROXY_URL || undefined
}

/** 把外部代理(若有)注入到 cfg.proxyUrl —— 仅当 cfg 自身未指定代理时填充,
 *  保持已显式配置的优先级。返回新对象, 不修改入参。 */
export function applyProxyToConfig(cfg: { proxyUrl?: string }): { proxyUrl?: string } {
  const proxy = getForeignProxy()
  if (proxy && !cfg.proxyUrl) {
    return { ...cfg, proxyUrl: proxy }
  }
  return cfg
}
