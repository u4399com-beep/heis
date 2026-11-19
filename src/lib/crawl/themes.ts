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
  layout: 'grid' | 'list' | 'shelf' | 'magazine' | 'minimal' | 'theater' | 'pili' | 'jiuxiao'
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
// 唯一主题: 九霄中文网 1:1 复刻
// 所有 CSS 值从 jiuxiaozw.com 实测 CSS 文件提取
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
      // --home-background: #fffaf7 (暖纸白)
      bg: '#fffaf7',
      // --home-surface: #ffffff (白卡片)
      surface: '#ffffff',
      // --home-soft: #f7f0eb (暖浅米)
      surfaceAlt: '#f7f0eb',
      // --home-text: #181614 (暖棕黑)
      text: '#181614',
      // --home-muted: #85786e (灰棕)
      textMuted: '#85786e',
      // --home-accent: #ce3b42 (红珊瑚)
      primary: '#ce3b42',
      primaryText: '#ffffff',
      // --home-accent-soft: #fae7e5 (浅粉)
      accent: '#e2a38b',
      // --home-border: #e8ddd3 (浅米边框)
      border: '#e8ddd3',
      // border-radius 实测: 8px(主), 12px(卡片), 4px(封面), 14px(banner)
      radius: '8px',
      // body font 实测
      fontFamily: '-apple-system,BlinkMacSystemFont,"Helvetica Neue","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif',
      // --ml-shadow: 0 6px 14px #34241233
      cardShadow: '0 6px 14px #34241233',
      headerStyle: 'solid',
      // --ml-name (band标题字体): Jiutian List Serif → Songti SC fallback
      titleFont: '"Songti SC","SimSun","Noto Serif SC",serif',
    },
    preview: ['#fffaf7', '#ce3b42', '#e2a38b'],
  },
]

/** 取主题 — 始终返回 jiuxiao (唯一主题) */
export function getTheme(_id: string | null | undefined): ThemeDef {
  return THEMES[0]
}
