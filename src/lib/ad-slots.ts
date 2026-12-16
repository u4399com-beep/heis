// ============================================================
// 广告位注册表 — 预设位定义(位置/尺寸上限/行为依据)
//
// 行为习惯分析(阅读站用户动线, 预设依据):
//   首页: 用户 8-15s 扫视首屏找书 → 主视觉下方横幅曝光最大(home_hero);
//         滚动到第 2 屏进入"挑选状态" → 信息流插卡点击率最高(home_feed)。
//   阅读页: 章节标题下方(正文开始前注意力集中, read_top);
//         正文中段 50% 处(长章滚动中段的自然停留点, read_mid);
//         正文读完 60-80% 处自然停顿(read_bottom), 不打断阅读(文末)。
//   列表页: 侧栏竖幅视线驻留长(list_sidebar); 与书籍卡等高混排位(list_inline)。
//   尺寸原则: 横幅不超内容宽(970/1200), 竖幅 ≤600 高; 超限由前端 object-fit 裁剪,
//   绝不撑破布局(容器 max-width + aspect 预留防 CLS)。
// ============================================================

export interface AdSlotDef {
  id: string
  name: string
  /** 前台位置说明(管理端展示) */
  position: string
  /** 尺寸上限(宽, 高 px) — 缺省渲染尺寸同此 */
  maxW: number
  maxH: number
  /** 行为依据(管理端展示, 辅助决策) */
  insight: string
}

export const AD_SLOTS: AdSlotDef[] = [
  { id: 'home_hero', name: '首页主视觉下方', position: '首页 · 主视觉/横幅正下方', maxW: 1200, maxH: 150, insight: '首屏停留 8-15s, 全站最大曝光位' },
  { id: 'home_feed', name: '首页信息流插卡', position: '首页 · 书卡列表第 2 屏位', maxW: 728, maxH: 360, insight: '挑选状态中图文混排, 点击率最高' },
  { id: 'read_top', name: '阅读页标题下方', position: '阅读页 · 章节标题与正文之间', maxW: 970, maxH: 120, insight: '正文开始前注意力集中, 跳出率低' },
  { id: 'read_mid', name: '阅读页正文中部', position: '阅读页 · 正文中段(约 50% 段落后)', maxW: 760, maxH: 220, insight: '长章滚动中段视线停留点, 完读率影响小' },
  { id: 'read_bottom', name: '阅读页正文末尾', position: '阅读页 · 正文之后/翻页按钮之前', maxW: 970, maxH: 250, insight: '读完率 60-80% 处自然停顿, 不打断阅读' },
  { id: 'list_sidebar', name: '分类/搜索页侧栏', position: '分类/搜索页 · 侧栏(桌面)', maxW: 360, maxH: 600, insight: '竖幅, 视线驻留时间长' },
  { id: 'list_inline', name: '列表页卡位', position: '分类/搜索页 · 与书籍卡等高混排', maxW: 360, maxH: 480, insight: '与内容同形, 原生感强' },
]

export function slotOf(id: string): AdSlotDef | undefined {
  return AD_SLOTS.find((s) => s.id === id)
}

/** slot id 白名单(服务端入参校验) */
export function isAdSlot(v: unknown): v is string {
  return typeof v === 'string' && AD_SLOTS.some((s) => s.id === v)
}
