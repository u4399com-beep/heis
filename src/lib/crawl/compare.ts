// ============================================================
// 章节比对模块 — 4 策略匹配(对标关关 CompareToChapter 1-4)
// 用于增量检测(新章是否已存在) + 跨源对齐(换源后章节号/标题漂移)
//
// 策略:
//   1. exactTitle  — 精确标题匹配(去首尾空白后全等)
//   2. chapterNum  — 章节序号匹配(从标题提取数字, 如"第123章 觉醒" → 123)
//   3. fuzzyTitle  — 模糊标题匹配(去标点/空格/序号前缀/修标记后比较)
//   4. contentHash — 内容指纹(正文前 200 字符的简易 hash, 判断内容是否实质相同)
//
// 用法:
//   - 增量检测: 新章 TOC 项 vs 库存章, 4 策略任一命中即视为已存在
//   - 跨源对齐: 换源重修时, 用 fuzzyTitle/chapterNum 把新源章节映射到旧源 idx
// ============================================================

/** 从标题提取章节序号("第123章 觉醒" / "123章" / "Chapter 123" → 123) */
export function extractChapterNum(title: string): number | null {
  if (!title) return null
  // 中文序号: 第N章 / 第N节 / 第N回
  let m = title.match(/第\s*(\d+)\s*[章节回卷部]/)
  if (m) return parseInt(m[1], 10)
  // 中文大写序号: 第十章 → 10
  const cnMap: Record<string, number> = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  m = title.match(/第([零一二三四五六七八九十百千]+)\s*[章节回卷部]/)
  if (m) {
    const s = m[1]
    if (/^\d+$/.test(s)) return parseInt(s, 10)
    // 简易中文数字解析(十/二十/十二)
    if (s === '十') return 10
    if (s.startsWith('十')) return 10 + (cnMap[s[1]] ?? 0)
    if (s.endsWith('十')) return (cnMap[s[0]] ?? 0) * 10
    const parts = s.split('十')
    if (parts.length === 2) return (cnMap[parts[0]] ?? 0) * 10 + (cnMap[parts[1]] ?? 0)
  }
  // 纯数字前缀: "123章" / "123. 觉醒"
  m = title.match(/^[\s]*(\d+)[\s.章节回卷部]/)
  if (m) return parseInt(m[1], 10)
  // English: "Chapter 123"
  m = title.match(/chapter\s*(\d+)/i)
  if (m) return parseInt(m[1], 10)
  return null
}

/** 模糊化标题: 去标点/空格/序号前缀/修标记, 只留核心标题文字 */
export function fuzzyTitle(title: string): string {
  if (!title) return ''
  let s = title
  // 去序号前缀: 第N章/N章/Chapter N/纯数字
  s = s.replace(/第[\d零一二三四五六七八九十百千]+\s*[章节回卷部]/, '')
  s = s.replace(/^[\s]*\d+[\s.章节回卷部]*/, '')
  s = s.replace(/chapter\s*\d+/i, '')
  // 去修标记: (修)/（修）/重修/修订/补修
  s = s.replace(/[（(]\s*(修|重修|修订|补修)\s*[）)]/g, '')
  s = s.replace(/[\s]*(修|重修|修订|补修)$/g, '')
  // 去标点与空白
  s = s.replace(/[，。！？、；：""''（）()【】\[\]{}…—\-_·\s]/g, '')
  return s.trim().toLowerCase()
}

/** 内容指纹: 正文前 200 字符去标签后的简易 hash(用于判断内容实质相同) */
export function contentFingerprint(html: string | null): string {
  if (!html) return ''
  const txt = html
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;|&#\d+;/gi, '')
    .replace(/\s+/g, '')
    .slice(0, 200)
  if (!txt) return ''
  // FNV-1a 32位简易 hash
  let h = 0x811c9dc5
  for (let i = 0; i < txt.length; i++) {
    h ^= txt.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export interface ChapterLike {
  title: string
  idx?: number
  content?: string | null
}

/** 策略 1: 精确标题匹配 */
export function matchExactTitle(a: ChapterLike, b: ChapterLike): boolean {
  return !!a.title && !!b.title && a.title.trim() === b.title.trim()
}

/** 策略 2: 章节序号匹配 */
export function matchChapterNum(a: ChapterLike, b: ChapterLike): boolean {
  const na = extractChapterNum(a.title)
  const nb = extractChapterNum(b.title)
  return na !== null && nb !== null && na === nb
}

/** 策略 3: 模糊标题匹配 */
export function matchFuzzyTitle(a: ChapterLike, b: ChapterLike): boolean {
  const fa = fuzzyTitle(a.title)
  const fb = fuzzyTitle(b.title)
  return fa.length > 0 && fa === fb
}

/** 策略 4: 内容指纹匹配 */
export function matchContentHash(a: ChapterLike, b: ChapterLike): boolean {
  const ha = contentFingerprint(a.content ?? null)
  const hb = contentFingerprint(b.content ?? null)
  return ha.length > 0 && ha === hb
}

/** 4 策略任一命中即视为同一章(增量去重用) */
export function isSameChapter(a: ChapterLike, b: ChapterLike): boolean {
  return matchExactTitle(a, b) || matchChapterNum(a, b) || matchFuzzyTitle(a, b) || matchContentHash(a, b)
}

/** 跨源对齐: 在旧章列表中找最佳匹配(换源重修用)
 *  返回匹配的旧章 idx, 未命中返回 null
 *  优先级: 精确标题 > 章节序号 > 模糊标题 > 内容指纹 */
export function alignChapter(
  newCh: ChapterLike,
  oldChapters: ChapterLike[],
): { idx: number; strategy: string } | null {
  // 1. 精确标题
  for (const o of oldChapters) {
    if (matchExactTitle(newCh, o)) return { idx: o.idx!, strategy: 'exactTitle' }
  }
  // 2. 章节序号
  for (const o of oldChapters) {
    if (matchChapterNum(newCh, o)) return { idx: o.idx!, strategy: 'chapterNum' }
  }
  // 3. 模糊标题
  for (const o of oldChapters) {
    if (matchFuzzyTitle(newCh, o)) return { idx: o.idx!, strategy: 'fuzzyTitle' }
  }
  // 4. 内容指纹
  for (const o of oldChapters) {
    if (matchContentHash(newCh, o)) return { idx: o.idx!, strategy: 'contentHash' }
  }
  return null
}

// ============================================================
// 内容相似度(对标关关 EqualsChapter): 近重复检测
// 精确 hash 去重只能抓完全相同的占位正文; 源站占位壳常有微差(空格/标点/随机后缀),
// 需相似度判定。Jaccard on 3-char shingles: |A∩B|/|A∪B|
// ============================================================

/** 提取 3 字符 shingle 集合(去标签去空白后的纯文本) */
export function shingles(html: string | null, size = 3): Set<string> {
  const txt = (html || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;|&#\d+;/gi, '')
    .replace(/\s+/g, '')
  const out = new Set<string>()
  if (txt.length < size) {
    if (txt) out.add(txt)
    return out
  }
  for (let i = 0; i <= txt.length - size; i++) out.add(txt.slice(i, i + size))
  return out
}

/** Jaccard 相似度: |A∩B| / |A∪B|, 空集返回 0 */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  // 遍历较小集合
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  for (const s of small) if (large.has(s)) inter++
  const union = a.size + b.size - inter
  return union > 0 ? inter / union : 0
}

/** 内容相似度(0~1): 两章正文去标签后 3-shingle Jaccard */
export function contentSimilarity(a: string | null, b: string | null): number {
  return jaccard(shingles(a), shingles(b))
}
