// ============================================================
// Legado 书源 → heis 采集规则转换器
// 将 legado 书源 JSON 格式 (yckceo/阅读app) 转换为 heis RuleConfig
//
// legado 格式参考: https://github.com/gedoor/legado
// 核心字段:
//   bookSourceName / bookSourceUrl / searchUrl / exploreUrl
//   ruleSearch: { bookList, name, author, bookUrl, coverUrl, intro, kind, lastChapter, wordCount }
//   ruleBookInfo: { name, author, coverUrl, intro, kind, lastChapter, wordCount, tocUrl }
//   ruleToc: { chapterList, chapterName, chapterUrl, nextTocUrl }
//   ruleContent: { content, nextContentUrl }
//
// legado 选择器语法:
//   @css:xxx → CSS 选择器 (heis 直接用)
//   @xpath:xxx → XPath (heis 直接用)
//   class.xxx → CSS class (转换为 .xxx)
//   id.xxx → CSS id (转换为 #xxx)
//   tag.xxx → CSS tag (转换为 xxx)
//   $.xxx → JSON 路径 (heis 直接用)
//   @text → 取文本 (heis attr='text')
//   @href → 取 href (heis attr='href')
//   @src → 取 src (heis attr='src')
//   @content → 取 content 属性 (heis attr='content')
//   @html → 取 HTML (heis attr='html')
//   ##regex##replacement → replaceFrom/replaceTo
//   {{xxx}} → 模板表达式 (heis 用 const + replaceFrom 近似)
//   <js>...</js> 或 @js:... → JS 规则 (heis 不支持, 跳过或用 regex 近似)
// ============================================================

/** legado 书源单条 */
export interface LegadoBookSource {
  bookSourceName?: string
  bookSourceUrl?: string
  bookSourceType?: number
  bookSourceGroup?: string
  searchUrl?: string
  exploreUrl?: string
  ruleSearch?: Record<string, string>
  ruleBookInfo?: Record<string, string>
  ruleToc?: Record<string, string>
  ruleContent?: Record<string, string>
  header?: string
  loginUrl?: string
  loginUi?: unknown
  enabled?: boolean
}

/** heis 规则种子 */
export interface HeisRuleSeed {
  name: string
  description: string
  enabled: boolean
  config: unknown
}

/** legado 选择器 → heis FieldRule 转换 */
function convertLegadoSelector(rule: string | undefined): {
  type: 'css' | 'xpath' | 'regex' | 'json' | 'const'
  expression: string
  attr?: string
  replaceFrom?: string
  replaceTo?: string
} | undefined {
  if (!rule || typeof rule !== 'string' || !rule.trim()) return undefined

  let s = rule.trim()

  // 提取 ##regex##replacement 后缀
  let replaceFrom: string | undefined
  let replaceTo: string | undefined
  const replaceMatch = s.match(/##(.+?)##(.*)$/)
  if (replaceMatch) {
    replaceFrom = replaceMatch[1]
    replaceTo = replaceMatch[2] || ''
    s = s.slice(0, replaceMatch.index).trim()
  }

  // @js: / <js>...</js> — heis 不支持 JS, 尝试提取简单 regex
  if (s.startsWith('@js:') || s.startsWith('<js>')) {
    // 尝试从 JS 中提取 match 正则 (常见模式: result.match(/xxx/))
    const matchRegex = s.match(/match\(['"]\/(.+?)\/['"]\)/)
    if (matchRegex) {
      return { type: 'regex', expression: matchRegex[1], attr: '0', replaceFrom, replaceTo }
    }
    // 无法转换的 JS, 返回 undefined (跳过该字段)
    return undefined
  }

  // {{xxx}} 模板 — heis 用 const 近似
  if (s.startsWith('{{') && s.endsWith('}}')) {
    return { type: 'const', expression: s.slice(2, -2), replaceFrom, replaceTo }
  }

  // $.xxx — JSON 路径
  if (s.startsWith('$.')) {
    return { type: 'json', expression: s.slice(1), replaceFrom, replaceTo }
  }

  // @css:xxx → CSS
  if (s.startsWith('@css:')) {
    const expr = s.slice(5)
    return parseCssWithAttr(expr, replaceFrom, replaceTo)
  }

  // @xpath:xxx → XPath
  if (s.startsWith('@xpath:')) {
    return { type: 'xpath', expression: s.slice(7), replaceFrom, replaceTo }
  }

  // class.xxx → .xxx
  if (s.startsWith('class.')) {
    const expr = s.slice(6).replace(/\./g, '.')
    return parseCssWithAttr('.' + expr, replaceFrom, replaceTo)
  }

  // id.xxx → #xxx
  if (s.startsWith('id.')) {
    const expr = s.slice(3)
    return parseCssWithAttr('#' + expr, replaceFrom, replaceTo)
  }

  // tag.xxx → xxx
  if (s.startsWith('tag.')) {
    const expr = s.slice(4)
    return parseCssWithAttr(expr, replaceFrom, replaceTo)
  }

  // text.xxx → :contains(xxx) (legado text 选择器)
  if (s.startsWith('text.')) {
    const expr = s.slice(5)
    return parseCssWithAttr(`*:contains(${expr})`, replaceFrom, replaceTo)
  }

  // 默认当 CSS 处理
  return parseCssWithAttr(s, replaceFrom, replaceTo)
}

/** 解析 CSS 表达式中的选择器 + @attr 后缀 */
function parseCssWithAttr(
  expr: string,
  replaceFrom?: string,
  replaceTo?: string,
): { type: 'css'; expression: string; attr?: string; replaceFrom?: string; replaceTo?: string } {
  // 查找最后的 @text / @href / @src / @content / @html / @textNodes
  const attrMatch = expr.match(/@(text|href|src|content|html|textNodes)$/)
  if (attrMatch) {
    const attr = attrMatch[1]
    const cssExpr = expr.slice(0, attrMatch.index).trim()
    // textNodes 特殊: 取所有文本节点, heis 用 html + clean
    if (attr === 'textNodes') {
      return { type: 'css', expression: cssExpr, attr: 'html', replaceFrom, replaceTo }
    }
    return { type: 'css', expression: cssExpr, attr, replaceFrom, replaceTo }
  }

  // 无 @attr 后缀, 默认取 text
  return { type: 'css', expression: expr, attr: 'text', replaceFrom, replaceTo }
}

/** 从 searchUrl 提取 URL 模板 (去掉 {{key}} {{page}} 等 legado 占位符) */
function extractSearchUrl(searchUrl: string | undefined): string {
  if (!searchUrl) return ''
  let s = searchUrl.trim()

  // 去掉 @js:{} / <js>...</js> 包裹
  if (s.startsWith('@js:')) {
    // 尝试从 JS 中提取 URL
    const urlMatch = s.match(/url['"]?\s*[:=]\s*['"]([^'"]+)['"]/)
    if (urlMatch) return urlMatch[1]
    return ''
  }
  if (s.startsWith('<js>')) {
    const urlMatch = s.match(/url['"]?\s*[:=]\s*['"]([^'"]+)['"]/)
    if (urlMatch) return urlMatch[1]
    return ''
  }

  // 去掉 JSON 配置部分 (逗号后 { 开头)
  const commaIdx = s.indexOf(',{')
  if (commaIdx > 0) s = s.slice(0, commaIdx)

  // legado {{key}} → heis {q} (搜索关键词)
  // legado {{page}} → heis {page}
  s = s.replace(/\{\{key\}\}/g, '%E5%89%91').replace(/\{\{page\}\}/g, '{page}')

  return s
}

/** 转换单个 legado 书源 → heis 规则 */
export function convertLegadoToHeis(source: LegadoBookSource): HeisRuleSeed | null {
  const name = source.bookSourceName?.trim()
  const sourceUrl = source.bookSourceUrl?.trim()
  if (!name || !sourceUrl || sourceUrl.startsWith('moyue://')) return null

  const rs = source.ruleSearch || {}
  const rb = source.ruleBookInfo || {}
  const rt = source.ruleToc || {}
  const rc = source.ruleContent || {}
  const searchUrl = extractSearchUrl(source.searchUrl)

  // 构建 heis config
  // 字段键必须与 SECTION_FIELD_DEFS (helpers.ts) 一致:
  //   list: title/url (不是 name/bookUrl)
  //   book: name/author/category/keywords/intro/cover/latestChapter/status
  //   toc: title/url
  //   content: content
  const config: Record<string, unknown> = {
    list: {
      enabled: true,
      urlTemplate: searchUrl || sourceUrl,
      itemSelector: convertLegadoSelector(rs.bookList || rs.bookUrl),
      fields: {
        title: convertLegadoSelector(rs.name),
        url: convertLegadoSelector(rs.bookUrl),
        author: convertLegadoSelector(rs.author),
        cover: convertLegadoSelector(rs.coverUrl),
        intro: convertLegadoSelector(rs.intro),
        category: convertLegadoSelector(rs.kind),
        latestChapter: convertLegadoSelector(rs.lastChapter),
        wordCount: convertLegadoSelector(rs.wordCount),
      },
      pagination: { enabled: false, maxPages: 1 },
    },
    book: {
      enabled: true,
      fields: {
        name: convertLegadoSelector(rb.name),
        author: convertLegadoSelector(rb.author),
        cover: convertLegadoSelector(rb.coverUrl),
        intro: convertLegadoSelector(rb.intro),
        category: convertLegadoSelector(rb.kind),
        latestChapter: convertLegadoSelector(rb.lastChapter),
        wordCount: convertLegadoSelector(rb.wordCount),
      },
    },
    toc: {
      enabled: true,
      itemSelector: convertLegadoSelector(rt.chapterList),
      fields: {
        title: convertLegadoSelector(rt.chapterName) || { type: 'css' as const, expression: 'a', attr: 'text' },
        url: convertLegadoSelector(rt.chapterUrl) || { type: 'css' as const, expression: 'a', attr: 'href' },
      },
      pagination: rt.nextTocUrl
        ? { enabled: true, nextLink: convertLegadoSelector(rt.nextTocUrl), maxPages: 20, joinWith: '' }
        : { enabled: false, maxPages: 1 },
    },
    content: {
      enabled: true,
      fields: {
        content: convertLegadoSelector(rc.content) || { type: 'css' as const, expression: '#content', attr: 'html' },
      },
      pagination: rc.nextContentUrl
        ? { enabled: true, nextLink: convertLegadoSelector(rc.nextContentUrl), maxPages: 10, joinWith: '<br/>' }
        : { enabled: false, maxPages: 1 },
    },
    fetch: {
      engine: 'auto',
      uaMode: 'desktop',
      autoCookie: true,
      referer: true,
      timeout: 20000,
      retries: 2,
    },
    clean: {
      removeSelectors: ['script', 'style', 'iframe', 'ins', 'noscript'],
      adPatterns: [],
      whitelist: ['p', 'br', 'b', 'strong', 'em', 'i', 'u'],
      normalize: true,
    },
  }

  // 如果有 tocUrl, 添加 tocLink
  if (rb.tocUrl) {
    const tocLink = convertLegadoSelector(rb.tocUrl)
    if (tocLink) {
      ;(config.book as Record<string, unknown>).tocLink = tocLink
    }
  }

  // 描述
  const descParts = [
    `legado 书源转换: ${name}`,
    source.bookSourceGroup ? `分组: ${source.bookSourceGroup}` : '',
    searchUrl ? `搜索: ${searchUrl.slice(0, 80)}` : '',
  ].filter(Boolean)

  return {
    name: `${name} (${sourceUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')})·legado转换`,
    description: descParts.join(' · ') + '. legado 选择器自动转换, 部分@js规则可能需手动调整.',
    enabled: source.enabled !== false,
    config,
  }
}

/** 批量转换 legado 书源数组 → heis 规则数组 */
export function convertLegadoArray(sources: LegadoBookSource[]): HeisRuleSeed[] {
  const results: HeisRuleSeed[] = []
  for (const src of sources) {
    const converted = convertLegadoToHeis(src)
    if (converted) results.push(converted)
  }
  return results
}
