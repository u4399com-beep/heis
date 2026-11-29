// ============================================================
// 九霄中文网 1:1 复刻 — 站点页脚
// 结构: 站名+描述 → 快速导航 → 分类浏览 → 友情链接 → 版权+条款
// 实测: 九霄中文网 / 九霄中文网提供玄幻... / 快速导航: 我的书架/排行榜/书单/... /
//       分类浏览: 玄幻/奇幻/武侠/.../文学 / 友情链接 / © 2026 九霄中文网
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { usePublic } from '../public/ctx'
import { fetchFooterLinks, type FooterLinksData } from '../public/data'
import type { ViewParams } from '../public/ctx'
import { JX } from './tokens'

// jiuxiaozw.com 实测快速导航
const QUICK_NAV = [
  { label: '我的书架', view: { view: 'home' } as ViewParams },
  { label: '排行榜', view: { view: 'category', cat: '排行' } as ViewParams },
  { label: '书单', view: { view: 'category', cat: '书单' } as ViewParams },
  { label: '最近更新', view: { view: 'home' } as ViewParams },
  { label: '完本小说', view: { view: 'category', cat: '完本' } as ViewParams },
  { label: '站点地图', view: { view: 'home' } as ViewParams },
]

// jiuxiaozw.com 实测分类浏览 (18 个)
const BROWSE_CATS = ['玄幻', '奇幻', '武侠', '仙侠', '都市', '现实', '官场', '乡土', '历史', '军事', '游戏', '体育', '科幻', '诸天无限', '悬疑', '轻小说', '言情', '文学']

export function JiuxiaoFooter() {
  const { site, navigate } = usePublic()
  const year = new Date().getFullYear()
  const [footerLinks, setFooterLinks] = useState<FooterLinksData | null>(null)

  useEffect(() => {
    let alive = true
    fetchFooterLinks(false, site.id).then((d) => { if (alive) setFooterLinks(d) })
    return () => { alive = false }
  }, [site.id])

  return (
    <footer className="mt-auto" style={{ background: JX.surface, borderTop: `1px solid ${JX.border}` }}>
      <div className="mx-auto max-w-5xl px-4 py-8">
        {/* 站名 + 描述 */}
        <div className="mb-6">
          <h3 className="text-lg font-bold" style={{ color: JX.text, fontFamily: JX.nameFont }}>
            {site.name}
          </h3>
          <p className="mt-1 text-sm leading-relaxed" style={{ color: JX.muted }}>
            {site.description || '提供玄幻、仙侠、都市、历史等小说免费在线阅读。查看作品简介、章节目录和最新更新，通过热门推荐与排行榜发现好书。'}
          </p>
        </div>

        {/* 三栏布局: 快速导航 + 分类浏览 + 友情链接 */}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          {/* 快速导航 */}
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider" style={{ color: JX.text2 }}>
              快速导航
            </h4>
            <ul className="space-y-1.5">
              {QUICK_NAV.map((item) => (
                <li key={item.label}>
                  <button
                    onClick={() => navigate(item.view)}
                    className="text-sm hover:opacity-70"
                    style={{ color: JX.muted }}
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* 分类浏览 */}
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider" style={{ color: JX.text2 }}>
              分类浏览
            </h4>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5">
              {BROWSE_CATS.map((cat) => (
                <button
                  key={cat}
                  onClick={() => navigate({ view: 'category', cat } as ViewParams)}
                  className="text-sm hover:opacity-70"
                  style={{ color: JX.muted }}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* 友情链接 */}
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider" style={{ color: JX.text2 }}>
              友情链接
            </h4>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5">
              {footerLinks?.friend && footerLinks.friend.length > 0 ? (
                footerLinks.friend.map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm hover:opacity-70"
                    style={{ color: JX.muted }}
                  >
                    {link.name}
                  </a>
                ))
              ) : (
                <>
                  <span className="text-sm" style={{ color: JX.muted }}>硬核指南</span>
                  <span className="text-sm" style={{ color: JX.muted }}>不找了导航</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 版权 + 条款 */}
        <div className="mt-8 border-t pt-4" style={{ borderColor: JX.border }}>
          <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-between">
            <p className="text-xs" style={{ color: JX.muted }} suppressHydrationWarning>
              © {year} {site.name} . {site.name} - 专注极速阅读体验
            </p>
            <div className="flex gap-3">
              <button className="text-xs hover:opacity-70" style={{ color: JX.muted }}>服务条款</button>
              <button className="text-xs hover:opacity-70" style={{ color: JX.muted }}>隐私政策</button>
            </div>
          </div>
        </div>
      </div>
    </footer>
  )
}
