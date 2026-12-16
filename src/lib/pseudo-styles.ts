// ============================================================
// 伪静态规则注册表 — 站群 12 种 URL 形态 (单一事实源, 零依赖)
// ============================================================
// 被三处共享, 本文件必须保持"纯模块"(无 Node/server 依赖):
//   1. next.config.ts   → pseudoRewrites() 生成 rewrite 表(非 query 风格的路径
//                         全部内部重写回同一前台路由 /?view=..&..=:.., 不新增页面路由)
//   2. 前台 ctx.tsx     → viewToUrl(按站点风格生成导航地址) / parseView(popstate
//                         反解伪静态路径; rewrite 是服务端内部行为, 浏览器地址栏
//                         仍是伪静态路径, 查询串为空, 必须从 pathname 反解)
//   3. 后台 SitesSection → 12 选项下拉 + 示例地址; API 路由校验 pseudoStatic 白名单
//
// 设计约束:
//   - 每种风格内 5 个视图(书/读/分类/标签/搜索)的前缀互不相同, 路径互不冲突;
//     跨风格允许同路径(如 html 与 txt 的 /read/:chapter.html), rewrite 目标相同,
//     生成时按 source 去重。
//   - 路径参数一律单 ID: 书籍页用 bookId, 阅读页只用 chapterId(前台所有
//     navigate({view:'read'}) 调用点均只携带 chapterId), 不依赖书 ID 组合路径。
//   - rewrite 源顺序: 带扩展名的源(含 php)排在前, 无扩展名源(dir 去斜杠变体 /
//     novel)排在后 —— path-to-regexp 的 :id 贪婪匹配 [^/]+, 若无扩展名源先出现,
//     /book/X.html 会被 /book/:id 抢匹配成 id="X.html"。
//   - 风格 id 稳定不变(入库到 Site.pseudoStatic); 新增风格只能追加, 不改旧 id。
// ============================================================

export type PseudoViewKey = 'book' | 'read' | 'category' | 'tag' | 'search'

export interface PseudoStyleDef {
  /** 风格 ID(入库值) */
  id: string
  /** 中文名 */
  name: string
  /** 一句话说明 */
  desc: string
  /** rewrite 源模板(path-to-regexp); query 风格为空串=走原生查询串, 不生成 rewrite */
  book: string
  read: string
  category: string
  tag: string
  search: string
}

/**
 * 12 种伪静态风格。模板语法 = Next.js rewrite source(path-to-regexp):
 *   /book/:id.html  → 捕获 id;  /book/:id/ → 末尾斜杠伪目录
 * 参数名即前台路由的查询键(book→id / read→chapter / category→cat / tag→tag / search→q),
 * destination 直接用同名参数, 服务端零转换。
 */
export const PSEUDO_STYLES: readonly PseudoStyleDef[] = [
  {
    id: 'query', name: '动态参数(默认)',
    desc: '原生查询串 /?view=book&id=…, 无需 rewrite, 开箱即用',
    book: '', read: '', category: '', tag: '', search: '',
  },
  {
    id: 'html', name: '目录HTML式',
    desc: '笔趣阁风: 目录 + .html 后缀, 最常见的小说站形态',
    book: '/book/:id.html', read: '/read/:chapter.html',
    category: '/category/:cat.html', tag: '/tag/:tag.html', search: '/search/:q.html',
  },
  {
    id: 'dir', name: '目录斜杠式',
    desc: '末尾斜杠伪目录, 层级感更像传统 CMS 栏目页',
    book: '/book/:id/', read: '/read/:chapter/',
    category: '/category/:cat/', tag: '/tag/:tag/', search: '/search/:q/',
  },
  {
    id: 'hyphen', name: '连字符式',
    desc: '前缀-参数 一级平铺, 根目录下无子目录层级',
    book: '/book-:id.html', read: '/read-:chapter.html',
    category: '/cat-:cat.html', tag: '/tag-:tag.html', search: '/search-:q.html',
  },
  {
    id: 'underline', name: '下划线式',
    desc: '前缀_参数 一级平铺, 早期 CMS 常见的下划线分隔',
    book: '/book_:id.html', read: '/read_:chapter.html',
    category: '/cat_:cat.html', tag: '/tag_:tag.html', search: '/search_:q.html',
  },
  {
    id: 'htm', name: 'HTM后缀式',
    desc: '短后缀 .htm, 静态化老站常见写法',
    book: '/book/:id.htm', read: '/read/:chapter.htm',
    category: '/category/:cat.htm', tag: '/tag/:tag.htm', search: '/search/:q.htm',
  },
  {
    id: 'shtml', name: 'SHTML式',
    desc: '服务器解析后缀 .shtml, 传统门户站风格',
    book: '/book/:id.shtml', read: '/read/:chapter.shtml',
    category: '/category/:cat.shtml', tag: '/tag/:tag.shtml', search: '/search/:q.shtml',
  },
  {
    id: 'php', name: 'PHP伪静态',
    desc: '杰奇 CMS 风: 静态 .php 入口 + 原查询键透传(/book.php?id=…)',
    book: '/book.php', read: '/reader.php',
    category: '/category.php', tag: '/tag.php', search: '/search.php',
  },
  {
    id: 'txt', name: 'TXT下载站式',
    desc: '久久小说下载网风: /txt/{id}.html 书籍, /read/{cid}.html 正文, /sort 分类',
    book: '/txt/:id.html', read: '/read/:chapter.html',
    category: '/sort/:cat.html', tag: '/tags/:tag.html', search: '/so/:q.html',
  },
  {
    id: 'novel', name: '无后缀式',
    desc: '起点/番茄风: 路径无扩展名, 简洁 REST 风格',
    book: '/novel/:id', read: '/chapter/:chapter',
    category: '/class/:cat', tag: '/label/:tag', search: '/find/:q',
  },
  {
    id: 'deep', name: '多级目录式',
    desc: '深层目录 + index.html, 模拟真实静态文件树',
    book: '/book/:id/index.html', read: '/read/:chapter/index.html',
    category: '/category/:cat/index.html', tag: '/tag/:tag/index.html', search: '/search/:q/index.html',
  },
  {
    id: 'mobile', name: '手机站式',
    desc: 'm 站目录前缀 /m/, 与主站路径隔离',
    book: '/m/book/:id.html', read: '/m/read/:chapter.html',
    category: '/m/category/:cat.html', tag: '/m/tag/:tag.html', search: '/m/search/:q.html',
  },
]

export const PSEUDO_STYLE_IDS: readonly string[] = PSEUDO_STYLES.map((s) => s.id)
/** 缺省风格 ID(站点未配置/历史数据/非法值统一回退) */
export const PSEUDO_DEFAULT_ID = 'query'

/** 按取风格定义; 未注册 id 回退 query(与 API/DB 默认一致) */
export function styleOf(id: string | null | undefined): PseudoStyleDef {
  if (id) {
    const s = PSEUDO_STYLES.find((x) => x.id === id)
    if (s) return s
  }
  return PSEUDO_STYLES[0]
}

/** 校验并归一风格 id: 注册表内原样返回, 其余回退 query */
export function normalizeStyleId(id: unknown): string {
  return typeof id === 'string' && PSEUDO_STYLE_IDS.includes(id) ? id : PSEUDO_DEFAULT_ID
}

// ---------------- 模板填充(构建地址) ----------------

const PARAM_RE = /:([A-Za-z]+)/

/** 伪静态路径段(单个参数 encoded 后)最大长度。
 *  溢出防护: q/tag/cat 等中文值 percent-encoding 每字 9 字符, 100 字长搜索词
 *  会产生 ~900 字符路径段 —— 超过本上限时 pseudoPathOf 返回 null, 调用方回退
 *  原生查询串地址(查询串是真实路由, 可承载长参数)。书籍/章节 cuid(≤40 字符)不受影响 */
export const PSEUDO_MAX_SEGMENT = 120
/** 路径反解安全上限: 超长 pathname 不跑正则(异常输入防御) */
export const PSEUDO_MAX_PATH = 2048

/** 模板中的参数名(book→id / read→chapter / category→cat / tag→tag / search→q); php 风格无参数返回 '' */
export function pseudoParamOf(template: string): string {
  return template.match(PARAM_RE)?.[1] ?? ''
}

/** 把模板首个 :param 替换为 encodeURIComponent(value); php 风格(无参数)原样返回 */
export function pseudoFill(template: string, value: string): string {
  if (!PARAM_RE.test(template)) return template
  return template.replace(PARAM_RE, encodeURIComponent(value))
}

/** 参数值 encoded 后是否超出伪静态路径段上限(溢出防护; 超长回退查询串风格) */
function segmentOverflow(value: string): boolean {
  return encodeURIComponent(value).length > PSEUDO_MAX_SEGMENT
}

/** 视图键 → 前台路由 view 参数值 */
const VIEW_OF: Record<PseudoViewKey, string> = {
  book: 'book', read: 'read', category: 'category', tag: 'keyword', search: 'search',
}

/** 视图键 → 前台路由查询参数键(book→id / read→chapter / category→cat / tag→tag / search→q)。
 *  php 风格参数在查询串, 由查询串取值; 其余风格参数在路径 */
export const PSEUDO_PARAM_KEY: Record<PseudoViewKey, string> = {
  book: 'id', read: 'chapter', category: 'cat', tag: 'tag', search: 'q',
}

/**
 * 按风格构建视图路径(不含查询串)。
 * - query 风格 / value 为空 → 返回 null(调用方回退原生查询串 viewToUrl)
 * - php 风格 → /book.php 形态, 参数由调用方以查询串附加(?id=…, rewrite 原样透传)
 */
export function pseudoPathOf(styleId: string | null | undefined, view: PseudoViewKey, value: string | undefined): string | null {
  const st = styleOf(styleId)
  if (st.id === PSEUDO_DEFAULT_ID) return null
  if (view !== 'book' && view !== 'read' && view !== 'category' && view !== 'tag' && view !== 'search') return null
  const template = st[view]
  if (!template) return null
  // php 风格(无路径参数)不要求 value; 其余风格缺 value 无法构建
  if (!pseudoParamOf(template)) return template
  const v = (value || '').trim()
  if (!v) return null
  // 溢出防护: encoded 段超长(长搜索词/长标签)回退 null → 调用方落回查询串地址
  if (segmentOverflow(v)) return null
  return pseudoFill(template, v)
}

// ---------------- rewrite 表(next.config.ts 消费) ----------------

export interface RewriteRule {
  source: string
  destination: string
}

/** 源排序权重: 含扩展名(.html/.htm/.php/index.html…)的源=0 先匹配; 无扩展名源=1 后匹配
 *  (防 /book/:id 贪婪抢匹配 /book/X.html, 详见文件头"设计约束") */
function sourceRank(source: string): number {
  return source.includes('.') ? 0 : 1
}

/**
 * 生成全部非 query 风格的 rewrite 规则(按 source 去重, 扩展名源优先)。
 * dir 风格额外产出"去尾斜杠变体": Next.js trailingSlash=false 时会 308 把
 * /book/X/ 归一到 /book/X, 该变体保证归一后仍命中同一视图。
 */
export function pseudoRewrites(): RewriteRule[] {
  const out: RewriteRule[] = []
  const seen = new Set<string>()
  const push = (source: string, view: PseudoViewKey) => {
    if (seen.has(source)) return
    const key = pseudoParamOf(source)
    const dest = key ? `/?view=${VIEW_OF[view]}&${key}=:${key}` : `/?view=${VIEW_OF[view]}`
    seen.add(source)
    out.push({ source, destination: dest })
  }
  for (const st of PSEUDO_STYLES) {
    if (st.id === PSEUDO_DEFAULT_ID) continue
    for (const view of ['book', 'read', 'category', 'tag', 'search'] as const) {
      const t = st[view]
      push(t, view)
      // 末尾斜杠伪目录 → 追加去斜杠变体(同一目标)
      if (t.endsWith('/')) push(t.slice(0, -1), view)
    }
  }
  // 稳定排序: 扩展名源先于无扩展名源; 同权重保持注册顺序
  return out.sort((a, b) => sourceRank(a.source) - sourceRank(b.source))
}

// ---------------- 路径反解(浏览器 popstate / 直达链接自检) ----------------

interface CompiledPseudo {
  re: RegExp
  view: PseudoViewKey
  key: string
}

function compileTemplate(template: string): RegExp {
  // 先整体转义正则特殊字符(含扩展名里的 .), 再把 :param 换成捕获组([^/]+) ——
  // 不转义时 /book/abc.shtml 会被 html 风格的 ".html" 当任意字符抢匹配出 id="abc.";
  // 末尾斜杠可选(兼容 Next 尾斜杠归一)
  const body = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(PARAM_RE, '([^/]+)')
  const src = template.endsWith('/') ? `${body.slice(0, -1)}/?` : body
  return new RegExp(`^${src}$`)
}

/** 编译表: 与 rewrite 同序(扩展名源优先), 跨风格同路径仅保留首个(目标一致)。
 *  php 风格(无路径参数)也入表: /book.php 等静态入口由路径判定视图, 参数值在查询串
 *  (matchPseudoPath 返回 key='' → 调用方从查询串按 PSEUDO_PARAM_KEY 取值) */
const COMPILED: CompiledPseudo[] = (() => {
  const list: CompiledPseudo[] = []
  const seen = new Set<string>()
  for (const st of PSEUDO_STYLES) {
    if (st.id === PSEUDO_DEFAULT_ID) continue
    for (const view of ['book', 'read', 'category', 'tag', 'search'] as const) {
      const t = st[view]
      if (seen.has(t)) continue
      seen.add(t)
      list.push({ re: compileTemplate(t), view, key: pseudoParamOf(t) })
    }
  }
  return list.sort((a, b) => sourceRank(a.re.source) - sourceRank(b.re.source))
})()

export interface PseudoPathMatch {
  view: PseudoViewKey
  /** 前台路由查询键(id/chapter/cat/tag/q); php 风格为空串(值在查询串) */
  key: string
  /** 已 decodeURIComponent 的路径参数值; php 风格为空串 */
  value: string
}

/** pathname → 视图匹配; 非伪静态路径返回 null(首页/静态资源等);
 *  超长 pathname(> PSEUDO_MAX_PATH)直接 null, 防异常巨串打满正则回溯 */
export function matchPseudoPath(pathname: string): PseudoPathMatch | null {
  if (!pathname || pathname.length < 4 || pathname.length > PSEUDO_MAX_PATH || pathname === '/') return null
  for (const c of COMPILED) {
    const m = c.re.exec(pathname)
    if (!m) continue
    let value = m[1] || ''
    try { value = decodeURIComponent(value) } catch { /* 非法编码原样返回 */ }
    return { view: c.view, key: c.key, value }
  }
  return null
}

/** 后台展示用: 给定风格的视图示例地址(参数以 {…} 占位) */
export function pseudoExample(styleId: string, view: PseudoViewKey = 'book'): string {
  const st = styleOf(styleId)
  const key = PSEUDO_PARAM_KEY[view]
  if (st.id === PSEUDO_DEFAULT_ID) return `/?view=${VIEW_OF[view]}&${key}={…}`
  const t = st[view]
  // php 风格(无路径参数)参数在查询串; 其余风格替换路径参数占位
  return PARAM_RE.test(t) ? t.replace(PARAM_RE, '{…}') : `${t}?${key}={…}`
}
