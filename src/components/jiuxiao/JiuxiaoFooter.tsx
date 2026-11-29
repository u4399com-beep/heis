// ============================================================
// 九霄中文网 1:1 复刻 — 站点页脚
// 站名+描述 + 底部导航 + 热门标签 + 友链 + 版权
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { usePublic } from '../public/ctx'
import { SuggestTagCloud } from '../public/bits'
import { fetchFooterLinks, type FooterLinksData } from '../public/data'
import type { ViewParams } from '../public/ctx'
import { JX } from './tokens'

export function JiuxiaoFooter() {
  const { site, navigate } = usePublic()
  const year = new Date().getFullYear()
  const [footerLinks, setFooterLinks] = useState<FooterLinksData | null>(null)

  useEffect(() => {
    let alive = true
    fetchFooterLinks(false, site.id).then((d) => { if (alive) setFooterLinks(d) })
    return () => { alive = false }
  }, [site.id])

  const navItems = [
    { label: '首页', view: { view: 'home' } as ViewParams },
    { label: '搜索', view: { view: 'search' } as ViewParams },
    { label: '更多书籍', view: { view: 'category' } as ViewParams },
  ]

  return (
    <footer className="mt-auto border-t" style={{ background: JX.surface, borderColor: JX.border }}>
      <div className="mx-auto max-w-5xl px-4 py-8">
        <div className="flex items-start gap-3">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-base font-black"
            style={{ background: `linear-gradient(135deg, ${JX.accent}, #e2a38b)`, color: '#fff', borderRadius: JX.radius }}
            aria-hidden
          >
            {site.name.slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold" style={{ color: JX.text, fontFamily: JX.nameFont }}>{site.name}</h3>
            <p className="mt-1 text-sm" style={{ color: JX.muted }}>{site.description || '您的免费在线小说图书馆'}</p>
          </div>
        </div>

        <nav className="mt-4 flex flex-wrap gap-4">
          {navItems.map((item) => (
            <button
              key={item.label}
              onClick={() => navigate(item.view)}
              className="text-sm font-medium hover:opacity-70"
              style={{ color: JX.accent }}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="mt-4"><SuggestTagCloud count={12} /></div>

        {footerLinks?.friend && footerLinks.friend.length > 0 && (
          <div className="mt-4 border-t pt-4" style={{ borderColor: JX.border }}>
            <p className="mb-2 text-xs font-medium" style={{ color: JX.muted }}>友情链接</p>
            <div className="flex flex-wrap gap-3">
              {footerLinks.friend.map((link) => (
                <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer" className="text-xs hover:opacity-70" style={{ color: JX.muted }}>{link.name}</a>
              ))}
            </div>
          </div>
        )}

        <div className="mt-6 border-t pt-4 text-center" style={{ borderColor: JX.border }}>
          <p className="text-xs" style={{ color: JX.muted }} suppressHydrationWarning>© {year} {site.name} · {site.domain}</p>
          <p className="mt-1 text-[11px]" style={{ color: JX.muted, opacity: 0.7 }}>本站所有内容均来自互联网，仅供学习交流，如有侵权请联系删除</p>
        </div>
      </div>
    </footer>
  )
}
