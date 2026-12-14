// ============================================================
// 内容鉴黄守卫 — 采集时检测非法/色情内容, 命中即拒绝采集跳过
// ============================================================
// 设计目标: 源站中混入的色情/淫秽小说在采集入口即拦截, 不入库不展示。
// 检测策略(双层):
//   1. 硬关键词(单命中即判非法): 直白的性器官/性行为描写术语, 命中任一即 block
//   2. 软关键词(累计阈值判定): 暧昧/擦边词汇(肉欲/缠绵/春情...), 累计命中数 ≥
//      threshold(默认3)才判非法, 避免正常言情小说误杀
//   3. 组合模式: 标题/简介中的"高亮词+数字"组合(如"NP/3P/群X/乱X"), 正则匹配
//
// 适用文本: 书名(短文本, 只走硬关键词+组合模式) / 简介(中等, 硬+软) / 正文(长,
//   硬关键词采样前 2000 字 + 软关键词全量阈值)。正文检测采样以控性能(万章书不逐字扫)。
//
// 规则配置(rule.clean.contentGuard):
//   { enabled?: boolean, extraHardKeywords?: string[], extraSoftKeywords?: string[],
//     threshold?: number, sampleContentLength?: number }
//   enabled 缺省 false —— 鉴黄默认关闭(runner 仅在 enabled === true 时调用本模块);
//   需要的规则显式设 enabled: true 开启(2026-12 用户指令: 关闭鉴黄拦截, 误杀代价高于漏拦)
// ============================================================

/** 硬关键词: 单命中即判非法(直白淫秽术语)。
 *  命中任一即拒绝采集 —— 这些词在正规小说中几乎不会作为书名/简介关键词出现 */
const HARD_KEYWORDS: readonly string[] = [
  // 性器官直白术语
  '肉棒', '阳具', '阴茎', '阴囊', '龟头', '子宫', '阴唇', '阴蒂', '乳房', '奶子',
  '乳晕', '乳头', '屁股沟', '菊花穴', '蜜穴', '花核', '花心', '小穴', '后穴', '肉壶',
  '肉洞', '肉壁', '肉棍', '大雕', '巨根', '紫涨', '紫红龟',
  // 性行为直白术语
  '抽插', '插进', '插入', '挺动', '挺腰', '抽送', '冲刺', '射精', '精液', '精水',
  '潮吹', '高潮', '绝顶', '内射', '外射', '吞精', '舔阴', '口交', '乳交', '肛交',
  '足交', '腿交', '深喉', '开苞', '破处', '破瓜', '泄欲', '性交', '做爱', '交媾',
  '交合', '肏', '操逼', '日逼', '干逼', '插逼', '性虐', '淫虐', '调教', '肉虐',
  // 淫秽题材标识
  '淫妻', '淫母', '淫女', '淫妇', '淫货', '淫水', '淫靡', '淫荡', '淫叫', '淫液',
  '淫汁', '骚货', '骚妇', '骚女', '骚穴', '骚水', '浪货', '浪妇', '浪女', '浪叫',
  '荡妇', '肉便器', '公共厕所', '精盆', '精厕', '母狗', '肉壶', '一夜情',
  // 非法题材(未成年人/乱伦/兽交)—— 绝对拦截
  '幼女', '幼童', '萝莉', '正太', '童贞', '童子鸡', '鸡奸', '恋童', '幼学',
  '兽交', '人兽', '兽奸', '人兽交', '狗交', '马交',
  '乱伦', '伦乱', ' incest', '母子恋', '父女恋', '兄妹恋', '姐弟恋', '乱性',
  '母狗调教', '奴性训练',
  // 招嫖/非法交易
  '约炮', '找小姐', '叫小姐', '嫖娼', '卖淫', '援交', '包夜', '全套服务', '上门服务',
  '裸聊', '裸舞', '裸秀', '黄网', '色情网站', 'av女优', '女优', '番号',
]

/** 软关键词: 暧昧/擦边词汇, 累计命中数 ≥ threshold 才判非法。
 *  正规章言/都市小说可能出现 1-2 个(缠绵/娇喘), 不应误杀; 密集出现才判定色情向 */
const SOFT_KEYWORDS: readonly string[] = [
  '肉欲', '情欲', '欲火', '春情', '春意', '春潮', '春光', '缠绵', '娇喘', '娇吟',
  '呻吟', '喘息', '扭动', '扭腰', '抚摸', '揉捏', '揉搓', '亲吻', '热吻', '湿吻',
  '肌肤相亲', '肌肤之亲', '酥麻', '酥软', '酥胸', '丰满', '曲线', '曼妙', '撩人',
  '诱惑', '魅惑', '妖媚', '媚眼', '含住', '吞咽', '挺拔', '坚硬', '湿润', '滑腻',
  '痉挛', '颤抖', '迎合', '索取', '占有', '侵犯', '征服', '屈服', '臣服', '跪伏',
  '捆绑', '束缚', '蒙眼', '鞭打', '滴蜡', 'SM', '奴役', '调教', '羞辱', '屈辱',
  '裸体', '赤裸', '全裸', '半裸', '裸露', '暴露', '酥胸半露', '春光外泄',
  '激情', '火热', '灼热', '燃烧', '干柴烈火', '欲罢不能', '欲仙欲死', '死去活来',
  ' NP', '3P', '群P', '多P', '乱交', '群交', '杂交', '混战', '车轮', '轮番',
  '后宫', '侍寝', '侍女', '男宠', '女宠', '面首', '男妃', '充入后宫',
]

/** 组合正则模式: 标题/简介中常见的色情小说标识性写法 */
const PATTERN_REGEXES: readonly RegExp[] = [
  // NP/3P/群X/乱X 等字母+汉字组合
  /(?:NP|3P|群P|多P|乱P|群X|乱X|多X)\b/,
  // "N男N女" / "一女N男" / "Np" 高亮题材
  /[一二三四五六七八九十2-9]+男[一二三四五六七八九十2-9]+女/,
  /一女[二三四五六七八九十2-9]+男/,
  /一男[二三四五六七八九十2-9]+女/,
  // 番号格式(色情片标识)
  /[a-zA-Z]{2,5}-\d{3,4}/i,
  // "全文H" / "高H" / "肉文" / "18禁" 标识
  /(?:全文)?[高纯大]H\b/,
  /(?:18禁|未?满18|R18|NC-?17|限制级)\b/,
  /肉文|黄文|色文|淫文/,
  // "无码"/"有码" 色情片术语
  /无码|有码|无修|未删节版|未删减版(?!电影)/,
]

export interface ContentGuardConfig {
  enabled?: boolean
  extraHardKeywords?: string[]
  extraSoftKeywords?: string[]
  /** 软关键词累计命中阈值, 默认 3 */
  threshold?: number
  /** 正文采样长度(前N字符参与硬关键词检测), 默认 3000 */
  sampleContentLength?: number
}

export interface GuardVerdict {
  blocked: boolean
  reason: string
  matchedHard: string[]
  matchedSoft: string[]
  matchedPattern: string[]
}

const NO_BLOCK: GuardVerdict = {
  blocked: false, reason: '', matchedHard: [], matchedSoft: [], matchedPattern: [],
}

/** 归一化文本: 转小写 + 去空白, 使关键词匹配对全半角/大小写/插空格鲁棒 */
function normalizeForGuard(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    // 全角→半角字母数字(使 NP/3P/SM 等英文关键词匹配全角写法)
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
}

/** 检测单段文本是否命中鉴黄规则。
 *  shortText=true 时只走硬关键词+组合模式(适用于书名等短文本, 软关键词在短文本中无统计意义) */
export function detectIllegalContent(
  text: string | null | undefined,
  cfg?: ContentGuardConfig | null,
  shortText = false,
): GuardVerdict {
  if (!text) return NO_BLOCK
  if (cfg?.enabled === false) return NO_BLOCK

  const norm = normalizeForGuard(text)
  if (!norm) return NO_BLOCK

  const hard = cfg?.extraHardKeywords?.length ? [...HARD_KEYWORDS, ...cfg.extraHardKeywords] : HARD_KEYWORDS
  const soft = shortText ? [] : (cfg?.extraSoftKeywords?.length ? [...SOFT_KEYWORDS, ...cfg.extraSoftKeywords] : SOFT_KEYWORDS)
  const threshold = cfg?.threshold ?? 3

  const matchedHard: string[] = []
  for (const kw of hard) {
    if (norm.includes(normalizeForGuard(kw))) {
      matchedHard.push(kw)
      if (matchedHard.length >= 1) break // 硬关键词单命中即足够, 提前退出
    }
  }
  if (matchedHard.length > 0) {
    return {
      blocked: true,
      reason: `命中硬关键词: ${matchedHard.join(',')}`,
      matchedHard, matchedSoft: [], matchedPattern: [],
    }
  }

  const matchedPattern: string[] = []
  for (const re of PATTERN_REGEXES) {
    if (re.test(norm)) {
      matchedPattern.push(re.source.slice(0, 30))
      break
    }
  }
  if (matchedPattern.length > 0) {
    return {
      blocked: true,
      reason: `命中组合模式: ${matchedPattern[0]}`,
      matchedHard: [], matchedSoft: [], matchedPattern,
    }
  }

  if (shortText) return NO_BLOCK

  // 软关键词累计阈值
  const matchedSoft: string[] = []
  for (const kw of soft) {
    if (norm.includes(normalizeForGuard(kw))) matchedSoft.push(kw)
  }
  if (matchedSoft.length >= threshold) {
    return {
      blocked: true,
      reason: `软关键词累计命中${matchedSoft.length}个(阈值${threshold}): ${matchedSoft.slice(0, 6).join(',')}`,
      matchedHard: [], matchedSoft, matchedPattern: [],
    }
  }

  return { ...NO_BLOCK, matchedSoft }
}

/** 书级鉴黄: 检测书名(短) + 简介(中)。
 *  任一段命中硬/模式即 block; 简介软关键词独立计数。
 *  返回 block=true 时本书应跳过采集(不入库) */
export function detectIllegalBook(
  name: string,
  intro: string,
  cfg?: ContentGuardConfig | null,
): GuardVerdict {
  if (cfg?.enabled === false) return NO_BLOCK
  // 书名: 短文本, 硬+模式
  const nameV = detectIllegalContent(name, cfg, true)
  if (nameV.blocked) return nameV
  // 简介: 中等文本, 硬+模式+软阈值
  const introV = detectIllegalContent(intro, cfg, false)
  if (introV.blocked) return introV
  // 书名软关键词 + 简介软关键词合并计数(书名出现1个擦边词+简介2个 = 3 → 判定)
  const combined = [...nameV.matchedSoft, ...introV.matchedSoft]
  const threshold = cfg?.threshold ?? 3
  if (combined.length >= threshold) {
    return {
      blocked: true,
      reason: `书名+简介软关键词累计${combined.length}个: ${combined.slice(0, 6).join(',')}`,
      matchedHard: [], matchedSoft: combined, matchedPattern: [],
    }
  }
  return NO_BLOCK
}

/** 章节正文鉴黄: 采样前 sampleContentLength 字符跑硬关键词(单命中即 block),
 *  全文跑软关键词阈值。block=true 时该章应拒绝入库(标记 contentStatus='blocked') */
export function detectIllegalChapter(
  content: string,
  cfg?: ContentGuardConfig | null,
): GuardVerdict {
  if (!content) return NO_BLOCK
  if (cfg?.enabled === false) return NO_BLOCK
  const sampleLen = cfg?.sampleContentLength ?? 3000
  // 硬关键词采样前 N 字(性能: 万章书不逐字扫硬词表)
  const sample = content.slice(0, sampleLen)
  const hardV = detectIllegalContent(sample, { ...cfg, threshold: 1 }, false)
  if (hardV.blocked) return hardV
  // 软关键词全量阈值(正文长, 软词分布稀疏需全量扫)
  const fullV = detectIllegalContent(content, cfg, false)
  if (fullV.blocked) return fullV
  return NO_BLOCK
}
