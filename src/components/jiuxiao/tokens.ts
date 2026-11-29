// ============================================================
// 九霄中文网 1:1 复刻 — 设计令牌系统
// 所有值从 jiuxiaozw.com CSS 文件实测提取
// ============================================================

export const JX = {
  // ---- 基础配色 ----
  bg: '#fffaf7',           // --home-background
  surface: '#ffffff',      // --home-surface
  soft: '#f7f0eb',          // --home-soft
  text: '#181614',          // --home-text
  text2: '#3b342e',         // 次级文字
  muted: '#85786e',         // --home-muted
  border: '#e8ddd3',        // --home-border
  accent: '#ce3b42',        // --home-accent (红珊瑚)
  accentSoft: '#fae7e5',    // --home-accent-soft

  // ---- 书单/卡片系统 (--ml-* 变量) ----
  paper: '#fbf8f2',         // --ml-paper
  chip: '#eee7da',          // --ml-chip
  line: '#e2dacb',          // --ml-line
  mlMuted: '#a3978b',       // --ml-muted
  mlFaint: '#a59a8f',       // --ml-faint
  rate: '#e5b278',          // --ml-rate (评分琥珀色)
  rateDark: '#b16a2f',      // 评分深色
  cardShadow: '0 6px 14px #34241233',  // --ml-shadow
  heroShadow: '0 1px 3px rgba(0,0,0,0.08)',

  // ---- 书单 band 交替底色 (6档) ----
  tones: ['#f5e6dc', '#f4efe0', '#f6e6df', '#f7eee1', '#f4e7db', '#f3efe2'],

  // ---- Banner (Hero) ----
  bannerBg: 'linear-gradient(115deg, #302c27, #6e5944)',
  bannerRadial: 'radial-gradient(at 65% 120%, #af7548 0, transparent 65%)',
  bannerOverlay: 'linear-gradient(100deg, #181513d9, #1815138c 62%, #1815134d)',
  bannerText: '#ffebc5',
  bannerSub: '#eee1cd',
  bannerCoverBg: '#c7b38f',
  bannerCoverBorder: '#f0dfc666',
  bannerCoverShadow: '4px 7px 14px #17131066',

  // ---- 阅读器 (reader) ----
  readerPaper: '#e7d2ae',   // --reader-paper (暖纸面)
  readerInk: '#352a18',      // --reader-ink (暖棕墨)
  readerPanel: '#faf3e5',    // --reader-panel
  readerBorder: '#c7b18d',   // 阅读器边框
  readerContainerBg: '#d9c6a6', // 容器底色
  readerWidth: '850px',      // --reader-width

  // ---- 字体 ----
  bodyFont: '-apple-system,BlinkMacSystemFont,"Helvetica Neue","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif',
  nameFont: '"Songti SC","SimSun","Noto Serif SC",serif',  // --ml-name (band标题)
  serifFont: '"Noto Serif SC","Songti SC","STSong",serif',  // --ml-serif
  readerFont: '"PingFang SC","Noto Sans CJK SC","Noto Sans SC","Microsoft YaHei",sans-serif',

  // ---- 圆角 ----
  radius: '8px',         // 通用
  cardRadius: '12px',    // 卡片
  coverRadius: '4px',    // 封面
  bannerRadius: '14px',  // Banner
  pillRadius: '9999px',  // 胶囊

  // ---- 间距 ----
  gap: {
    xs: '4px',
    sm: '8px',
    md: '12px',
    lg: '16px',
    xl: '24px',
  },

  // ---- 书单定义 (首页 curated lists) ----
  bands: [
    { title: '绿色军营', desc: '新兵连、特种部队和蓝天上的战机，当兵的日子。', tone: 0 },
    { title: '从秦到唐', desc: '大秦、两汉、魏晋南北朝到大唐，一路往下读。', tone: 1 },
    { title: '西幻冒险', desc: '魔法、地下城、冒险者公会，组队出发。', tone: 2 },
    { title: '千章以内完本', desc: '一千章以内讲完的好故事，追得完。', tone: 3 },
    { title: '综武江湖', desc: '笑傲、神雕、天龙，走一遍各家的江湖。', tone: 4 },
    { title: '两个世界来回跑', desc: '这边修炼，那边享福，一扇门连着两个世界。', tone: 5 },
  ],
} as const
