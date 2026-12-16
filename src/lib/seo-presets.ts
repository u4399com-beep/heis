// ============================================================
// SEO 预设注册表 — 12 套 TDK 模板风格 (单一事实源, 零依赖)
// ============================================================
// 被三处共享, 本文件必须保持"纯模块"(无 Node/server 依赖):
//   1. SSR page.tsx generateMetadata → 爬虫首屏 TDK(搜索引擎实际抓取的内容)
//   2. 前台各视图 useSiteSEO → 客户端标题/描述(与 SSR 同预设同结果, 消除水合前后不一致)
//   3. 后台 SitesSection → 12 选项下拉 + 示例标题
//
// 设计约束:
//   - 模板占位符: {site}=站点SEO标题(title||name) {sitename}=站点名 {book}=书名
//     {author} {chapter}=章节名 {q} {tag} {cat} {keywords}=书籍关键词 {intro}=简介
//     {words}=字数文案 {status}=连载状态 {chapters}=章节数 {sitedesc}=站点描述
//   - 缺失占位符填空串后, 孤立分隔符(_ - · | : 逗号 空引号)由 cleanup 统一收口
//   - 预设 id 稳定不变(入库到 Site.seoPreset); 新增预设只能追加, 不改旧 id
//   - classic 预设 = 历史 SSR 拼法逐字段对齐(升级零变化)
// ============================================================

export type SeoViewKey = 'home' | 'book' | 'read' | 'search' | 'keyword' | 'category'

export interface SeoPresetDef {
  /** 预设 ID(入库 Site.seoPreset) */
  id: string
  /** 中文名 */
  name: string
  /** 一句话说明 */
  desc: string
  /** 各视图标题模板 */
  titles: Record<SeoViewKey, string>
  /** 各视图描述模板 */
  descriptions: Record<SeoViewKey, string>
  /** GEO 强化预设: 自然语言句式/事实密度高, 对 AI 引擎引用友好 */
  geo?: boolean
}

/**
 * 12 套 SEO 预设。模板语法 = {占位符} 直接替换;
 * classic 与历史 SSR 拼法对齐(book: "书名 - 站点" / read: "章节 - 书名 - 站点" / …),
 * 其余 11 套覆盖常见小说站标题策略(长尾词/下载词/免费词/作者词/品牌前置/极简/AI 句式)。
 */
export const SEO_PRESETS: readonly SeoPresetDef[] = [
  {
    id: 'classic', name: '经典书名式(默认)',
    desc: '「书名 - 站点」经典三段式, 与历史版本零变化',
    titles: {
      home: '{site}',
      book: '{book} - {site}',
      read: '{chapter} - {book} - {site}',
      search: '搜索"{q}" - {site}',
      keyword: '标签:{tag} - {site}',
      category: '分类:{cat} - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{intro}',
      read: '{intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '"{tag}"相关小说 - {sitedesc}',
      category: '{cat}分类下的小说 - {sitedesc}',
    },
  },
  {
    id: 'brand', name: '品牌前置式',
    desc: '站点品牌放最前, 强化品牌词排名与站群辨识度',
    titles: {
      home: '{site}',
      book: '{site} - {book}全文阅读',
      read: '{site} - {chapter}',
      search: '{site}搜索:{q}',
      keyword: '{site}标签:{tag}',
      category: '{site}{cat}频道',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{site}提供《{book}》({author}著){words}小说全文在线阅读, {sitedesc}',
      read: '{site}提供《{book}》{chapter}在线阅读, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{site}的"{tag}"主题小说聚合页, {sitedesc}',
      category: '{site}的{cat}分类小说列表, {sitedesc}',
    },
  },
  {
    id: 'longtail', name: '长尾流量式',
    desc: '书名+最新章节+无弹窗等长尾词组合, 吃泛需求流量',
    titles: {
      home: '{site} - 免费小说在线阅读网',
      book: '{book}最新章节列表_无弹窗阅读 - {site}',
      read: '{chapter}_{book}最新章节_无弹窗 - {site}',
      search: '{q}小说搜索结果 - {site}',
      keyword: '{tag}类小说 - {site}',
      category: '{cat}小说大全_最新{cat}排行榜 - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}最新章节列表页面, {author}著, {words}, {status}, 无弹窗广告在线阅读, {sitedesc}',
      read: '{chapter}是《{book}》的章节之一, 无弹窗在线阅读, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}主题小说推荐与在线阅读, {sitedesc}',
      category: '{cat}分类小说大全, 按最新更新排序, {sitedesc}',
    },
  },
  {
    id: 'txt', name: 'TXT下载式',
    desc: '主打全本 TXT 下载词, 匹配下载型用户搜索习惯',
    titles: {
      home: '{site} - 小说TXT全本下载',
      book: '{book}TXT全本下载_{book}全文阅读 - {site}',
      read: '{chapter} - {book}TXT下载 - {site}',
      search: '{q} - 站内搜索 - {site}',
      keyword: '{tag}TXT下载 - {site}',
      category: '{cat}小说TXT下载 - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}TXT全本免费下载, {author}著, {words}, 支持在线阅读与整本下载, {sitedesc}',
      read: '《{book}》{chapter}在线阅读与TXT下载, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}主题小说在线阅读与TXT下载, {sitedesc}',
      category: '{cat}分类小说TXT下载列表, {sitedesc}',
    },
  },
  {
    id: 'free', name: '免费阅读式',
    desc: '突出"免费阅读"高转化词, 契合网文用户核心诉求',
    titles: {
      home: '{site} - 免费小说阅读网',
      book: '{book}免费阅读_{book}最新章节 - {site}',
      read: '{chapter}免费阅读 - {book} - {site}',
      search: '{q}免费小说搜索 - {site}',
      keyword: '{tag}免费小说 - {site}',
      category: '{cat}免费小说大全 - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}免费全本在线阅读, {author}著, {words}, {status}, {sitedesc}',
      read: '{chapter}免费阅读, 《{book}》{words}, {intro}',
      search: '在{site}中免费搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}主题免费小说推荐, {sitedesc}',
      category: '{cat}分类免费小说列表, {sitedesc}',
    },
  },
  {
    id: 'author', name: '作者署名式',
    desc: '书名_作者 双关键词, 吃"作者+作品"精确检索',
    titles: {
      home: '{site}',
      book: '{book}_{author} - {site}',
      read: '{chapter} - {book}({author}) - {site}',
      search: '搜索"{q}" - {site}',
      keyword: '{tag} - {site}',
      category: '{cat} - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}是{author}创作的{words}{status}小说, {intro}',
      read: '{chapter}, 选自{author}《{book}》, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}相关小说 - {sitedesc}',
      category: '{cat}分类下的小说 - {sitedesc}',
    },
  },
  {
    id: 'chapter', name: '章节前置式',
    desc: '章节名打头, 吃"章节名"精确长尾(网文真实搜索形态)',
    titles: {
      home: '{site}',
      book: '{book} - {site}',
      read: '{chapter}·{book} - {site}',
      search: '搜索"{q}" - {site}',
      keyword: '{tag} - {site}',
      category: '{cat} - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{intro}',
      read: '{chapter}, 《{book}》{words}, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}相关小说 - {sitedesc}',
      category: '{cat}分类下的小说 - {sitedesc}',
    },
  },
  {
    id: 'clean', name: '极简短标题式',
    desc: '只留核心词, 标题极短, 移动端搜索结果不被截断',
    titles: {
      home: '{site}',
      book: '{book}',
      read: '{chapter}',
      search: '{q}',
      keyword: '{tag}',
      category: '{cat}小说',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}, {author}著, {words}, {sitedesc}',
      read: '{chapter}, 《{book}》, {intro}',
      search: '在{site}中搜索"{q}", {sitedesc}',
      keyword: '{tag}主题小说, {sitedesc}',
      category: '{cat}小说列表, {sitedesc}',
    },
  },
  {
    id: 'keyword', name: '关键词聚合式',
    desc: '书名+书籍关键词堆叠, 提升关键词覆盖面(适合采集来源关键词丰富的库)',
    titles: {
      home: '{site} - {sitename}小说阅读网',
      book: '{book}_{keywords} - {site}',
      read: '{chapter}_{book} - {site}',
      search: '{q}小说 - {site}',
      keyword: '{tag}小说大全 - {site}',
      category: '{cat}小说排行榜 - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}, {author}著, {keywords}, {sitedesc}',
      read: '{chapter}, 选自《{book}》, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}主题小说聚合, {sitedesc}',
      category: '{cat}小说排行榜, {sitedesc}',
    },
  },
  {
    id: 'online', name: '在线阅读式',
    desc: '书名+在线阅读+未删减, 稳定吃"书名+在线看"需求词',
    titles: {
      home: '{site} - 小说在线阅读网',
      book: '{book}在线阅读_未删减全本 - {site}',
      read: '{chapter}在线阅读 - {book} - {site}',
      search: '{q}在线阅读 - {site}',
      keyword: '{tag}小说在线阅读 - {site}',
      category: '{cat}小说在线阅读 - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}在线阅读, {author}著, {words}未删减全本, {sitedesc}',
      read: '《{book}》{chapter}在线阅读, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}主题小说在线阅读, {sitedesc}',
      category: '{cat}分类小说在线阅读, {sitedesc}',
    },
  },
  {
    id: 'update', name: '追更式',
    desc: '主打"最新章节/今天更新", 吸引追更型读者回访',
    titles: {
      home: '{site} - 今日更新小说',
      book: '{book}最新章节_{status} - {site}',
      read: '{book}最新章节:{chapter} - {site}',
      search: '搜索"{q}" - {site}',
      keyword: '{tag}小说 - {site}',
      category: '{cat}小说今日更新 - {site}',
    },
    descriptions: {
      home: '{sitedesc}',
      book: '{book}最新章节持续更新中, {author}著, {words}, {status}, {sitedesc}',
      read: '{chapter}, 《{book}》最新章节, {intro}',
      search: '在{site}中搜索"{q}"相关的小说, {sitedesc}',
      keyword: '{tag}相关小说, {sitedesc}',
      category: '{cat}分类今日更新小说, {sitedesc}',
    },
  },
  {
    id: 'geo', name: 'AI引擎友好式(GEO)',
    desc: '自然语言完整句式+事实密度(作者/字数/状态), 对 ChatGPT/Perplexity 等生成式引擎引用最友好',
    geo: true,
    titles: {
      home: '{site} - 免费小说在线阅读与TXT下载',
      book: '{book}（{author}著，{words}，{status}）在线阅读 - {site}',
      read: '《{book}》{chapter}在线阅读 - {site}',
      search: '关于"{q}"的小说搜索结果 - {site}',
      keyword: '{tag}小说推荐与在线阅读 - {site}',
      category: '{cat}小说完整列表 - {site}',
    },
    descriptions: {
      home: '{sitename}提供免费小说在线阅读: {sitedesc} 覆盖各分类 {chapters} 万章节内容, 支持网页阅读与TXT下载。',
      book: '{book}是{author}创作的{words}{status}小说。{intro} 本站提供《{book}》全文在线阅读。',
      read: '《{book}》{chapter}, {words}。{intro}',
      search: '{site}站内搜索"{q}"的结果页, {sitedesc}',
      keyword: '{site}整理的{tag}主题小说合集, 含书名、作者、字数等信息, {sitedesc}',
      category: '{site}的{cat}分类完整书单, {sitedesc}',
    },
  },
]

export const SEO_PRESET_IDS: readonly string[] = SEO_PRESETS.map((p) => p.id)
/** 缺省预设 ID(站点未配置/历史数据/非法值统一回退) */
export const SEO_PRESET_DEFAULT_ID = 'classic'

/** 取预设定义; 未注册 id 回退 classic */
export function seoPresetOf(id: string | null | undefined): SeoPresetDef {
  if (id) {
    const p = SEO_PRESETS.find((x) => x.id === id)
    if (p) return p
  }
  return SEO_PRESETS[0]
}

/** 校验并归一预设 id: 注册表内原样返回, 其余回退 classic */
export function normalizeSeoPreset(v: unknown): string {
  return typeof v === 'string' && SEO_PRESET_IDS.includes(v) ? v : SEO_PRESET_DEFAULT_ID
}

// ---------------- 模板合成 ----------------

/** 模板变量(book/read/q/tag/cat 等视图主数据由调用方供给) */
export interface SeoVars {
  /** 站点 SEO 标题(title||name), 建议调用方已做回退 */
  site?: string
  sitename?: string
  book?: string
  author?: string
  chapter?: string
  q?: string
  tag?: string
  cat?: string
  keywords?: string
  /** 简介/正文摘要(调用方自行截断, 合成器再统一收口) */
  intro?: string
  /** 字数文案(如 "300 万字") */
  words?: string
  /** 连载状态文案(已完结/连载中) */
  status?: string
  /** 章节规模(如 "1.2 万章" 或总数) */
  chapters?: string
  sitedesc?: string
}

/** 清洗合成结果: 折叠空白 → 丢弃残缺括号组/空引号(先于分隔符折叠, 去掉的括号会
 *  制造相邻分隔符) → 合并相邻重复分隔符 → 去首尾孤立分隔符 */
function cleanup(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/[""「」]{2}/g, '')
    // 括号内仅剩助词/分隔符(变量空缺) → 整组丢弃: （著，，）/ () / （，）
    .replace(/（[\s,，、;；著]*）/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/《\s*》/g, '')
    .replace(/(?:\s*_\s*){2,}/g, '_')
    .replace(/(?:\s*·\s*){2,}/g, '·')
    .replace(/(?:\s*,\s*){2,}/g, ',')
    .replace(/(?:\s*-\s*){2,}/g, ' - ')
    .replace(/[_·|]\s*-\s*/g, ' - ')
    .replace(/\s*-\s*[_·|]/g, ' - ')
    .replace(/[:：]\s*-\s*/g, ' - ')
    .replace(/^\s*[-–—_·|,，:：\s]+/, '')
    .replace(/[-–—_·|,，:：\s]+$/, '')
    .trim()
}

const VIEW_KEYS: readonly SeoViewKey[] = ['home', 'book', 'read', 'search', 'keyword', 'category']

/** 全部占位键(缺失变量填空串, 防止模板残留字面 {book} 等占位符) */
const SEO_VAR_KEYS: readonly (keyof SeoVars)[] = [
  'site', 'sitename', 'book', 'author', 'chapter', 'q', 'tag', 'cat',
  'keywords', 'intro', 'words', 'status', 'chapters', 'sitedesc',
]

function fill(template: string, vars: SeoVars): string {
  let s = template
  // 遍历全部已知占位键(而非 vars 自身键): 缺失变量替换为空串, 不残留 {book} 字面量
  for (const k of SEO_VAR_KEYS) {
    s = s.split(`{${k}}`).join(vars[k] || '')
  }
  return cleanup(s)
}

/** 标题长度上限(SERP 展示普遍 ~60 汉字, 留余量到 80) */
export const SEO_TITLE_MAX = 80
/** 描述长度上限(与历史 SSR .slice(0,200) 一致) */
export const SEO_DESC_MAX = 200

/** 按预设合成标题; 视图非法回退 home 模板, 结果截断到 SEO_TITLE_MAX;
 *  极端空变量(如实体缺失)落回站点名, 永不返回空标题 */
export function composeTitle(presetId: string | null | undefined, view: SeoViewKey, vars: SeoVars): string {
  const p = seoPresetOf(presetId)
  const key: SeoViewKey = (VIEW_KEYS as readonly string[]).includes(view) ? view : 'home'
  const out = fill(p.titles[key], vars).slice(0, SEO_TITLE_MAX)
  return out || vars.site || ''
}

/** 按预设合成描述; 结果截断到 SEO_DESC_MAX; 空结果落回站点描述 */
export function composeDescription(presetId: string | null | undefined, view: SeoViewKey, vars: SeoVars): string {
  const p = seoPresetOf(presetId)
  const key: SeoViewKey = (VIEW_KEYS as readonly string[]).includes(view) ? view : 'home'
  const out = fill(p.descriptions[key], vars).slice(0, SEO_DESC_MAX)
  return out || vars.sitedesc || ''
}

/** 后台展示用: 给定预设的书籍页示例标题(全变量填充样例) */
export function seoPresetExample(presetId: string): string {
  return composeTitle(presetId, 'book', {
    site: '夜读小说网', sitename: '夜读', book: '斗破苍穹', author: '天蚕土豆',
    keywords: '玄幻,废柴流', words: '530 万字', status: '已完结',
  })
}
