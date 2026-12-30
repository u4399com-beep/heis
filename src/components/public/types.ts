// ============================================================
// 前台站群公共类型定义
// ============================================================

export type BookStatus = 'completed' | 'ongoing' | 'unknown'

/** 站群站点（/api/admin/sites 返回结构） */
export interface SiteInfo {
  id: string
  name: string
  domain: string
  themeId: string
  title: string
  description: string
  keywords: string
  icbm: string
  geoRegion: string
  geoPlacename: string
  offset: number
  /** 伪静态风格 id(12 种, 见 @/lib/pseudo-styles; 旧数据缺字段 → 按 query 处理) */
  pseudoStatic?: string
  /** SEO 预设 id(12 套, 见 @/lib/seo-presets; 旧数据缺字段 → 按 classic 处理) */
  seoPreset?: string
  /** GEO: 是否允许 AI 爬虫收录(旧数据缺字段 → 允许) */
  aiIndex?: boolean
  /** GEO: 放行 AI 爬虫 token 逗号表(见 @/lib/ai-bots) */
  aiBots?: string
  /** 前台预设语种(zh-CN | zh-TW | en; 旧数据缺字段 → 简体) */
  lang?: string
  isDefault: boolean
  status: boolean
}

/** 分类（/api/admin/categories 返回结构） */
export interface CategoryItem {
  id: string
  name: string
  _count?: { books: number }
}

/** 书籍列表项（/api/public/books 完整字段；/api/public/search 结果不含 latestChapter/updatedAt，故为可选） */
export interface BookItem {
  id: string
  name: string
  author: string
  intro: string
  cover: string
  status: BookStatus | string
  wordCount: number
  latestChapter?: string
  category: string
  categoryId?: string | null
  updatedAt?: string
}

/** 书籍详情（/api/public/book 中的 book 字段; rr-d: sourceUrl 已从公开面剥离, 仅管理端 API 提供） */
export interface BookDetail {
  id: string
  name: string
  author: string
  intro: string
  cover: string
  status: BookStatus | string
  keywords: string
  wordCount: number
  latestChapter: string
  category: string
  categoryId: string | null
  updatedAt: string
}

/** 目录章节项 */
export interface TocChapter {
  id: string
  idx: number
  title: string
  wordCount: number
  /** 所属卷名(kk-a 番茄规则提取; 旧数据/无卷源为空串 → 目录不分组) */
  volume?: string
}

/** 书籍标签项 */
export interface BookTagHit {
  tag: string
  hits: number
  source?: string
}

/** 章节数据（/api/public/chapter） */
export interface ChapterData {
  chapter: {
    id: string
    idx: number
    title: string
    content: string
    /** 反爬编码正文(API 返回段落打乱+XOR 密文, fetchChapter 解码后填入 content) */
    contentEnc?: string[]
    contentKey?: string
    wordCount: number
    /** 内容完整性(采集端 checktxt): ok=正常; truncated/failed/empty → 阅读页提示"内容不完整" */
    contentStatus?: string
  }
  book: {
    id: string
    name: string
    author: string
    status: BookStatus | string
    keywords: string
  }
  prev: { id: string; title: string } | null
  next: { id: string; title: string } | null
}

/** 搜索结果（/api/public/search） */
export interface SearchData {
  q: string
  books: BookItem[]
  relatedTags: { tag: string; bookId: string; bookName: string }[]
}

/** 关键词落地页数据（/api/public/keyword） */
export interface KeywordData {
  tag: string
  book: {
    id: string
    name: string
    author: string
    intro: string
    cover: string
    status: BookStatus | string
    wordCount: number
    category: string
  } | null
  otherBooks: { id: string; name: string; author: string }[]
  related: string[]
}
