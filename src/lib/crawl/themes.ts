// ============================================================
// 主题模版注册表 — 单一主题: 九霄中文网 1:1 复刻
// 完全抛弃原有 10 套多主题模式, 仅保留 jiuxiaozw.com 精确复刻
//
// 配色/字体/阴影/圆角 全部从 jiuxiaozw.com CSS 文件实测提取:
//   --home-background: #fffaf7
//   --home-text: #181614
//   --ml-paper: #fbf8f2
//   --ml-rate: #e5b278
//   --ml-shadow: 0 6px 14px #34241233
//   banner: linear-gradient(115deg, #302c27, #6e5940)
// ============================================================

/** 阅读页布局原型 */
export type ReadLayoutKind = 'classic' | 'immersive' | 'paginated' | 'pili'

/** 阅读专属变量 */
export interface ReadVars {
  layout: ReadLayoutKind
  measure: number
  lineHeight: number
  fontBase: number
  indent: boolean
  justify: boolean
  toolbar: 'inline' | 'floating' | 'bottom'
  texture: 'none' | 'paper' | 'vignette'
  chapterDeco: 'rule' | 'ornament' | 'none'
}

/** 阅读缺省值 */
export const READ_DEFAULTS: ReadVars = {
  layout: 'classic',
  measure: 680,
  lineHeight: 2,
  fontBase: 17,
  indent: true,
  justify: false,
  toolbar: 'inline',
  texture: 'none',
  chapterDeco: 'rule',
}

/** 主题里允许只写部分阅读字段 */
export type ThemeReadConfig = Partial<ReadVars>

/** 取主题的完整阅读配置 */
export function readOf(theme?: { read?: ThemeReadConfig } | null): ReadVars {
  return { ...READ_DEFAULTS, ...(theme?.read || {}) }
}

/** 中文标签 */
export const READ_LAYOUT_LABEL: Record<ReadLayoutKind, string> = {
  classic: '典书版',
  immersive: '沉浸暗夜',
  paginated: '分页横滑',
  pili: '书屋版',
}

export interface ThemeDef {
  id: string
  name: string
  desc: string
  layout: 'grid' | 'list' | 'shelf' | 'magazine' | 'minimal' | 'theater' | 'pili' | 'jiuxiao' | 'ijj'
  dark: boolean
  read?: ThemeReadConfig
  vars: {
    bg: string
    surface: string
    surfaceAlt: string
    text: string
    textMuted: string
    primary: string
    primaryText: string
    accent: string
    border: string
    radius: string
    fontFamily: string
    cardShadow: string
    headerStyle: 'solid' | 'gradient' | 'transparent' | 'split' | 'centered' | 'pili'
    titleFont?: string
  }
  preview: [string, string, string]
}

// ============================================================
// 主题注册表 — 九霄中文网 + 久久小说下载网 两套 1:1 复刻
// 所有 CSS 值从源站实测 CSS 文件提取
// ============================================================
export const THEMES: ThemeDef[] = [
  {
    id: 'jiuxiao',
    name: '九霄书城',
    desc: '九霄中文网 1:1 复刻·暖纸白底·Hero轮播+书单band+评分卡片',
    layout: 'jiuxiao',
    dark: false,
    read: {
      layout: 'classic', measure: 850, lineHeight: 1.6, fontBase: 22,
      indent: true, justify: false, toolbar: 'floating', texture: 'paper', chapterDeco: 'none',
    },
    vars: {
      bg: '#fffaf7',
      surface: '#ffffff',
      surfaceAlt: '#f7f0eb',
      text: '#181614',
      textMuted: '#85786e',
      primary: '#ce3b42',
      primaryText: '#ffffff',
      accent: '#e2a38b',
      border: '#e8ddd3',
      radius: '8px',
      fontFamily: '-apple-system,BlinkMacSystemFont,"Helvetica Neue","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif',
      cardShadow: '0 6px 14px #34241233',
      headerStyle: 'solid',
      titleFont: '"Songti SC","SimSun","Noto Serif SC",serif',
    },
    preview: ['#fffaf7', '#ce3b42', '#e2a38b'],
  },
  {
    // 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 —— Jieqi CMS yellow 主题
    // CSS 值从 skin/yellow/style.css + home.css 实测提取:
    //   --bg:#f3efe7(暖米) --paper:#fffdf8(纸白) --ink:#1f2937(深石板)
    //   --brand:#0f766e(墨绿) --accent:#b45309(琥珀) --line:#e5dccd(米线)
    //   --radius:14px --shadow:0 10px 30px rgba(17,24,39,0.08)
    id: 'ijj',
    name: '久久书库',
    desc: '久久小说下载网 1:1 复刻·独立外壳+源站真实CSS·酒红顶栏/最新上传/版主推荐/分类热门/热榜/专题书单',
    layout: 'ijj',
    dark: false,
    read: {
      layout: 'classic', measure: 800, lineHeight: 1.85, fontBase: 18,
      indent: true, justify: false, toolbar: 'floating', texture: 'paper', chapterDeco: 'rule',
    },
    vars: {
      bg: '#f3efe7',
      surface: '#fffdf8',
      surfaceAlt: '#eef9f7',
      text: '#1f2937',
      textMuted: '#6b7280',
      primary: '#0f766e',
      primaryText: '#ffffff',
      accent: '#b45309',
      border: '#e5dccd',
      radius: '14px',
      fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",Arial,sans-serif',
      cardShadow: '0 10px 30px rgba(17,24,39,0.08)',
      headerStyle: 'solid',
      titleFont: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif',
    },
    preview: ['#f3efe7', '#0f766e', '#b45309'],
  },
  // ============================================================
  // 通用主题模版 ×6 — 互不依赖的独立设计语言, 共用 GenericThemeShell 通用壳
  // (theme.layout 选首页构图 HomeGrid/Shelf/Magazine/Minimal/List/Theater;
  //  vars.headerStyle 选页头形态 solid/gradient/transparent/split/centered;
  //  read 选阅读原型 classic/immersive/paginated; 配色刻意避开靛蓝系, 走 简洁/大气/高级感)
  // ============================================================
  {
    // 墨玉青 · 暗色: 深墨底 + 青玉主色 + 软金点缀, 衬线标题, 书架式首页, 分体页头
    id: 'inkjade',
    name: '墨玉青',
    desc: '暗夜墨玉·深墨底色+青玉主色+软金点缀·衬线书架式首页·分体页头·沉浸阅读',
    layout: 'shelf',
    dark: true,
    read: {
      layout: 'immersive', measure: 760, lineHeight: 2.0, fontBase: 18,
      indent: true, justify: false, toolbar: 'floating', texture: 'vignette', chapterDeco: 'ornament',
    },
    vars: {
      bg: '#0f1512',
      surface: '#151d19',
      surfaceAlt: '#1c2621',
      text: '#e4ebe6',
      textMuted: '#8c9c93',
      primary: '#3fae7e',
      primaryText: '#0b1410',
      accent: '#d4b06a',
      border: '#253229',
      radius: '10px',
      fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif',
      cardShadow: '0 12px 32px rgba(0,0,0,0.45)',
      headerStyle: 'split',
      titleFont: '"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif',
    },
    preview: ['#0f1512', '#3fae7e', '#d4b06a'],
  },
  {
    // 绯月 · 亮色: 暖象牙纸感 + 绯红/酒红主色 + 古金点缀, 全衬线杂志风, 居中刊头
    id: 'crimson',
    name: '绯月',
    desc: '绯月纸刊·暖象牙纸感+绯红主色+古金点缀·衬线杂志双栏头版·居中刊头·典书阅读',
    layout: 'magazine',
    dark: false,
    read: {
      layout: 'classic', measure: 700, lineHeight: 2.1, fontBase: 18,
      indent: true, justify: true, toolbar: 'inline', texture: 'paper', chapterDeco: 'ornament',
    },
    vars: {
      bg: '#f6efe6',
      surface: '#fffdf9',
      surfaceAlt: '#f1e4d6',
      text: '#2a1a1a',
      textMuted: '#7a6157',
      primary: '#9b1b30',
      primaryText: '#ffffff',
      accent: '#a06a22',
      border: '#e7d8c8',
      radius: '4px',
      fontFamily: '"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif',
      cardShadow: '0 2px 12px rgba(107,29,48,0.10)',
      headerStyle: 'centered',
      titleFont: '"Playfair Display","Didot","Bodoni MT","Noto Serif SC","Songti SC","SimSun",serif',
    },
    preview: ['#f6efe6', '#9b1b30', '#a06a22'],
  },
  {
    // 青瓷 · 亮色: 青瓷雾霭浅底 + 深青主色, 14px 圆角通透留白, 极简文字列表, 透明页头
    id: 'celadon',
    name: '青瓷',
    desc: '青瓷雾霭·浅青底+深青主色·极简留白文字列表·透明页头·14px通透圆角·分页横滑阅读',
    layout: 'minimal',
    dark: false,
    read: {
      layout: 'paginated', measure: 720, lineHeight: 1.85, fontBase: 17,
      indent: true, justify: false, toolbar: 'bottom', texture: 'none', chapterDeco: 'rule',
    },
    vars: {
      bg: '#edf3f0',
      surface: '#ffffff',
      surfaceAlt: '#e2ebe6',
      text: '#1f2d2a',
      textMuted: '#5f736c',
      primary: '#1f7a6d',
      primaryText: '#ffffff',
      accent: '#5f8f78',
      border: '#d4e1da',
      radius: '14px',
      fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif',
      cardShadow: '0 6px 20px rgba(31,122,109,0.08)',
      headerStyle: 'transparent',
      titleFont: '"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif',
    },
    preview: ['#edf3f0', '#1f7a6d', '#5f8f78'],
  },
  {
    // 暮云 · 亮色: 暮色暖灰底 + 暮霞酒红主色 + 焦橙点缀, 粗体展示字, 影院横幅, 渐变页头
    id: 'dusk',
    name: '暮云',
    desc: '暮云影院·暮色暖灰底+暮霞酒红+焦橙点缀·影院式沉浸横幅·渐变页头·粗体展示标题',
    layout: 'theater',
    dark: false,
    read: {
      layout: 'classic', measure: 780, lineHeight: 1.75, fontBase: 19,
      indent: true, justify: false, toolbar: 'floating', texture: 'vignette', chapterDeco: 'rule',
    },
    vars: {
      bg: '#e8dfd5',
      surface: '#f7f1ea',
      surfaceAlt: '#e0d3c5',
      text: '#2a2320',
      textMuted: '#6b5c51',
      primary: '#6b2f3a',
      primaryText: '#ffffff',
      accent: '#b45309',
      border: '#d8cbbb',
      radius: '16px',
      fontFamily: '"Helvetica Neue","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif',
      cardShadow: '0 18px 40px rgba(80,45,30,0.16)',
      headerStyle: 'gradient',
      titleFont: '"Impact","Arial Black","Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif',
    },
    preview: ['#e8dfd5', '#6b2f3a', '#b45309'],
  },
  {
    // 霜白 · 亮色: 冷冽霜白纸面 + 石墨墨色 + 单一朱砂点睛, 2px 直角极简阴影, 榜单式行列表
    id: 'frost',
    name: '霜白',
    desc: '霜白·冷冽霜白纸面+石墨墨色+朱砂点睛·榜单式行列表·直角极简·净澈利落',
    layout: 'list',
    dark: false,
    read: {
      layout: 'classic', measure: 640, lineHeight: 1.7, fontBase: 16,
      indent: true, justify: false, toolbar: 'inline', texture: 'none', chapterDeco: 'rule',
    },
    vars: {
      bg: '#f7f8f9',
      surface: '#ffffff',
      surfaceAlt: '#eef1f3',
      text: '#1f2326',
      textMuted: '#6b7278',
      primary: '#d0342c',
      primaryText: '#ffffff',
      accent: '#b82a24',
      border: '#e3e6e9',
      radius: '2px',
      fontFamily: '"Helvetica Neue",Helvetica,Arial,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif',
      cardShadow: '0 1px 2px rgba(15,23,42,0.04), 0 8px 24px rgba(15,23,42,0.04)',
      headerStyle: 'solid',
      titleFont: '"Helvetica Neue",Helvetica,Arial,"PingFang SC","Microsoft YaHei",sans-serif',
    },
    preview: ['#f7f8f9', '#d0342c', '#b82a24'],
  },
  {
    // 鎏金 · 亮色: 香槟纸面 + 炭黑按钮高对比 + 鎏金点缀, Didone 展示字, 宽绰留白网格, 分体页头
    id: 'gilt',
    name: '鎏金',
    desc: '鎏金·香槟纸面+炭黑高对比+鎏金点缀·宽绰留白网格首页·分体页头·奢雅大气',
    layout: 'grid',
    dark: false,
    read: {
      layout: 'paginated', measure: 820, lineHeight: 1.9, fontBase: 18,
      indent: true, justify: false, toolbar: 'bottom', texture: 'paper', chapterDeco: 'ornament',
    },
    vars: {
      bg: '#f5eedf',
      surface: '#fffaef',
      surfaceAlt: '#ece1c8',
      text: '#23201c',
      textMuted: '#6e6353',
      primary: '#1f1c18',
      primaryText: '#e8c98a',
      accent: '#b8923f',
      border: '#e2d7bf',
      radius: '8px',
      fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif',
      cardShadow: '0 10px 30px rgba(60,45,20,0.10)',
      headerStyle: 'split',
      titleFont: '"Didot","Bodoni MT","Playfair Display","Noto Serif SC","Songti SC","SimSun",serif',
    },
    preview: ['#f5eedf', '#1f1c18', '#b8923f'],
  },
]

/** 取主题 — 按 id 返回对应主题, 缺省回退 jiuxiao */
export function getTheme(id: string | null | undefined): ThemeDef {
  if (id) {
    const t = THEMES.find((x) => x.id === id)
    if (t) return t
  }
  return THEMES[0]
}
