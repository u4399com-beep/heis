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
]

/** 取主题 — 按 id 返回对应主题, 缺省回退 jiuxiao */
export function getTheme(id: string | null | undefined): ThemeDef {
  if (id) {
    const t = THEMES.find((x) => x.id === id)
    if (t) return t
  }
  return THEMES[0]
}
