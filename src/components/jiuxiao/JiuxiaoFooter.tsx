// ============================================================
// 九霄中文网 1:1 复刻 — 站点页脚
// 使用 jiuxiaozw.com 的 CSS 变量(var(--home-*))
// 结构: 站名+描述 → 快速导航/分类浏览/友情链接(三栏) → 版权+条款
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { usePublic } from '../public/ctx'
import { fetchFooterLinks, type FooterLinksData } from '../public/data'
import type { ViewParams } from '../public/ctx'

const QUICK_NAV = [
  { label: '我的书架', view: { view: 'home' } as ViewParams },
  { label: '排行榜', view: { view: 'category', cat: '排行' } as ViewParams },
  { label: '书单', view: { view: 'category', cat: '书单' } as ViewParams },
  { label: '最近更新', view: { view: 'home' } as ViewParams },
  { label: '完本小说', view: { view: 'category', cat: '完本' } as ViewParams },
  { label: '站点地图', view: { view: 'home' } as ViewParams },
]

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
    <footer className="mt-auto" style={{ background: 'var(--home-surface)', borderTop: '1px solid var(--home-border)' }}>
      <div className="mx-auto max-w-5xl px-4 py-8">
        {/* 站名 + 描述 */}
        <div className="mb-6">
          <h3 className="text-lg font-bold" style={{ color: 'var(--home-text)', fontFamily: '"Songti SC","SimSun",serif' }}>
            {site.name}
          </h3>
          <p className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--home-muted)' }}>
            {site.description || '提供玄幻、仙侠、都市、历史等小说免费在线阅读。查看作品简介、章节目录和最新更新，通过热门推荐与排行榜发现好书。'}
          </p>
        </div>

        {/* 三栏: 快速导航 + 分类浏览 + 友情链接 */}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--home-text)' }}>快速导航</h4>
            <ul className="space-y-1.5">
              {QUICK_NAV.map((item) => (
                <li key={item.label}>
                  <button onClick={() => navigate(item.view)} className="text-sm hover:opacity-70" style={{ color: 'var(--home-muted)' }}>{item.label}</button>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--home-text)' }}>分类浏览</h4>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5">
              {BROWSE_CATS.map((cat) => (
                <button key={cat} onClick={() => navigate({ view: 'category', cat } as ViewParams)} className="text-sm hover:opacity-70" style={{ color: 'var(--home-muted)' }}>{cat}</button>
              ))}
            </div>
          </div>
          <div>
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--home-text)' }}>友情链接</h4>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5">
              {footerLinks?.friend && footerLinks.friend.length > 0 ? (
                footerLinks.friend.map((link) => (
                  <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer" className="text-sm hover:opacity-70" style={{ color: 'var(--home-muted)' }}>{link.name}</a>
                ))
              ) : (
                <>
                  <span className="text-sm" style={{ color: 'var(--home-muted)' }}>硬核指南</span>
                  <span className="text-sm" style={{ color: 'var(--home-muted)' }}>不找了导航</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 版权 */}
        <div className="mt-8 border-t pt-4" style={{ borderColor: 'var(--home-border)' }}>
          <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-between">
            <p className="text-xs" style={{ color: 'var(--home-muted)' }} suppressHydrationWarning>
              © {year} {site.name} . {site.name} - 专注极速阅读体验
            </p>
            <div className="flex gap-3">
              <button className="text-xs hover:opacity-70" style={{ color: 'var(--home-muted)' }}>服务条款</button>
              <button className="text-xs hover:opacity-70" style={{ color: 'var(--home-muted)' }}>隐私政策</button>
            </div>
          </div>
        </div>
      </div>
    </footer>
  )
}
