// ============================================================
// 伪静态 URL 构建 — 站群跨站书籍页地址
// 站点级伪静态: Site.pseudoStatic 选择 12 种风格(src/lib/pseudo-styles.ts 注册表):
//   query → /?view=book&id={id}   (原生查询串, 默认, 开箱可用)
//   其余 11 种 → /book/{id}.html 等路径形态(next.config rewrites 内部重写回同一路由)
// 每个站点用各自风格: 链轮跨站书籍链必须按「目标站点」的风格生成, 否则指向
// 未 rewrite 的路径(该站若无对应 rewrite 规则则 404)。
// ============================================================

import { PSEUDO_DEFAULT_ID, styleOf, pseudoFill, pseudoParamOf } from './pseudo-styles'

/**
 * 构建书籍页路径 (不含域名), 按站点伪静态风格:
 * - styleId='query'(缺省) → /?view=book&id={id}
 * - 其余风格 → 该风格的书籍页路径(/book/{id}.html / txt/{id}.html /book.php?id=… 等)
 * bookId 为空时返回站点首页路径。
 */
export function buildBookUrl(bookId: string, styleId: string = PSEUDO_DEFAULT_ID): string {
  const id = (bookId || '').trim()
  if (!id) return '/'
  const st = styleOf(styleId)
  if (st.id === PSEUDO_DEFAULT_ID) return `/?view=book&id=${encodeURIComponent(id)}`
  // php 风格参数在查询串; 其余风格替换路径参数
  return pseudoParamOf(st.book) ? pseudoFill(st.book, id) : `${st.book}?id=${encodeURIComponent(id)}`
}
