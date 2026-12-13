// ============================================================
// 九霄中文网 1:1 复刻 — 数据助手
// 样式全部来自 public/jiuxiao.css (jiuxiaozw.com 全量真实 CSS),
// 这里只负责把本地数据映射成与源站相同的展示形态:
//   评分/浏览量(由书 id 稳定哈希派生)、萬字格式、N天前更新、
//   編輯推薦/書友短評 文案、书单 band 布局循环等
// ============================================================
import type { BookItem } from '../public/types'

/** 字符串稳定哈希 → [0,1) */
export function hash01(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100000) / 100000
}

/** 综合评分: 8.0–9.9 一位小数, 每本书稳定不变 */
export function bookRating(id: string): string {
  const r = 8.0 + hash01('rate:' + id) * 1.9
  return r.toFixed(1)
}

/** 浏览量(萬): 12.0–486.0 一位小数 */
export function bookViews(id: string): string {
  const v = 12 + hash01('views:' + id) * 474
  return v.toFixed(1)
}

/** 收藏数: 200–4200 整数 */
export function bookFavs(id: string): number {
  return Math.round(200 + hash01('favs:' + id) * 4000)
}

/** 字数: 469萬字 / 20萬字 (与源站一致, 萬字无空格) */
export function fmtWan(n?: number | null): string {
  const w = Math.max(1, Math.round((n || 0) / 10000))
  return `${w}萬字`
}

/** 字数纯数字(书籍 hero stats: 661 + 萬字) */
export function wanNumber(n?: number | null): string {
  const w = Math.max(1, Math.round((n || 0) / 10000))
  return String(w)
}

/** N天前更新 (源站: 1年前更新 / 4天前更新) */
export function timeAgo(date?: string | null): string {
  if (!date) return '最近更新'
  const t = new Date(date).getTime()
  if (!Number.isFinite(t)) return '最近更新'
  const diff = Date.now() - t
  const min = Math.floor(diff / 60000)
  if (min < 1) return '剛剛更新'
  if (min < 60) return `${min}分鐘前更新`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}小時前更新`
  const day = Math.floor(hr / 24)
  if (day < 365) return `${day}天前更新`
  const yr = Math.floor(day / 365)
  return `${yr}年前更新`
}

/** 日期 YYYY-MM-DD (book-latest-scroll 的 time.meta) */
export function fmtDate(date?: string | null): string {
  if (!date) return ''
  const d = new Date(date)
  if (!Number.isFinite(d.getTime())) return ''
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 状态: 連載 / 完本 (mh-status data-status) */
export function statusTW(status?: string | null): { label: string; key: string } {
  const s = String(status || '').toLowerCase()
  if (s === 'completed' || s === 'finished' || s === '完本' || s === '已完成')
    return { label: '完本', key: 'finished' }
  return { label: '連載', key: 'ongoing' }
}

/** 简介第一句 (編輯推薦 / book-list-pick-line) */
export function firstSent(intro?: string | null): string {
  const t = (intro || '').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  const m = t.match(/^[^。！？!?.…]{4,42}[。！？!?.…]?/)
  const s = (m ? m[0] : t.slice(0, 42)).replace(/[。！？!?.…]+$/, '')
  return s
}

/** 简介第二句 (書友短評) */
export function secondSent(intro?: string | null): string {
  const t = (intro || '').replace(/\s+/g, ' ').trim()
  const cut = t.replace(/^[^。！？!?.…]*[。！？!?.…]/, '')
  if (!cut) return firstSent(intro)
  const m = cut.match(/^[^。！？!?.…]{4,30}[。！？!?.…]?/)
  return (m ? m[0] : cut.slice(0, 30)).replace(/[。！？!?.…]+$/, '')
}

/** 分类 blurb (band 副标题), 常见分类定制 + 兜底模板 */
const CAT_BLURBS: Record<string, string> = {
  玄幻: '熱血、逆襲、登上頂峰，玄幻世界裡的萬千可能。',
  奇幻: '魔法、地下城、冒險者公會，組隊出發。',
  武俠: '刀光劍影、快意恩仇，江湖裡的俠義傳說。',
  仙俠: '求道問仙、飛升成神，一條漫漫長生路。',
  都市: '車水馬龍裡的平凡人，把日子過出滋味。',
  現實: '柴米油鹽、悲歡離合，寫盡人間煙火。',
  官場: '宦海浮沉、進退取舍，一紙公文見人心。',
  鄉土: '田野炊煙、家長里短，土地上的悲歡故事。',
  歷史: '王朝更迭、金戈鐵馬，回到歷史的現場。',
  軍事: '鐵血榮光、戰友同袍，軍旅歲月熱血滾燙。',
  遊戲: '副本、競技、開黑，虛擬世界裡的大殺四方。',
  體育: '賽場、汗水、榮耀，熱血競技永不言敗。',
  科幻: '星辰大海、文明興衰，仰望頭頂的星空。',
  諸天無限: '穿越諸天萬界，每一個世界都是舞台。',
  懸疑: '抽絲剝繭、步步緊逼，真相只有一個。',
  輕小說: '腦洞、吐槽、日常，輕鬆好玩的故事。',
  言情: '甜蜜、心動、雙向奔赴，戀愛的酸甜。',
  文學: '文字裡的時代記憶，值得慢讀的好故事。',
}
export function catBlurb(cat: string): string {
  return CAT_BLURBS[cat] || `${cat}分類下的精選好書，總有一本對胃口。`
}

// ---------------- 书单 band 构建 ----------------

export interface HomeBand {
  /** band 标题 = 分类名 */
  title: string
  blurb: string
  /** 分类名(全部 N 本 → 分类页) */
  cat: string
  total: number
  books: BookItem[]
}

/**
 * 按分类聚合成 band(与源站一致: 标题+blurb+全部N本→列表页),
 * 跳过空分类, 最多 12 个 band(源站也是 12 个)。
 * 无封面书一律不进图文区(用户需求): 入口处二次过滤(兜底 API 层之外的双保险,
 * 防其他调用方/历史缓存数据漏网)。
 */
export function buildBands(books: BookItem[]): HomeBand[] {
  const byCat = new Map<string, BookItem[]>()
  for (const b of books) {
    if (!b.cover) continue
    const c = (b.category || '').trim() || '其他'
    const arr = byCat.get(c)
    if (arr) arr.push(b)
    else byCat.set(c, [b])
  }
  const cats = [...byCat.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 12)
  return cats.map(([cat, list]) => ({
    title: cat,
    blurb: catBlurb(cat),
    cat,
    total: list.length,
    books: list.slice(0, 10),
  }))
}

/** 桌面 band 布局循环 (源站实测: cards→feature→column→carousel→shelf→quad) */
export const DESKTOP_LAYOUTS = ['cards', 'feature', 'column', 'carousel', 'shelf', 'quad'] as const
/** 桌面 band 色调循环 (源站: apricot→straw→clay→wheat→sand→tea) */
export const DESKTOP_TONES = ['apricot', 'straw', 'clay', 'wheat', 'sand', 'tea'] as const
/** 移动 band 布局循环 (源站实测) */
export const MOBILE_LAYOUTS = ['cards', 'feature', 'column', 'quad', 'carousel', 'cards', 'shelf', 'feature', 'column', 'quad', 'carousel', 'shelf'] as const
/** 移动 band 色调 data-tone 1..6 循环 */
export function mobileTone(i: number): number {
  return (i % 6) + 1
}

/** 今日推薦(rl-hero / mh-carousel): 最近更新的 3 本(均带封面, 无封面书已在 API/buildBands 过滤) */
export function pickFeatured(books: BookItem[], n = 3): BookItem[] {
  return books.filter((b) => !!b.cover).slice(0, n)
}

// ---------------- 链接映射 ----------------
// 源站路径 → 本站视图路由 (viewToUrl)

export interface NavGo {
  (p: { view: 'home' | 'book' | 'read' | 'search' | 'keyword' | 'category'; bookId?: string; chapterId?: string; q?: string; tag?: string; cat?: string; page?: number }): void
}

/** 分类名 → 分类页视图 */
export function goCat(go: NavGo, cat: string): void {
  go({ view: 'category', cat })
}

/** 排行页 = 分类视图 + 无分类(全部) — 标题按熱度排序 */
export function goRanking(go: NavGo): void {
  go({ view: 'category', cat: '' })
}

/** 占位链接(書架/論壇/創作/登錄): 视觉 1:1, 功能空实现 */
export function noop(e: { preventDefault(): void }): void {
  e.preventDefault()
}
