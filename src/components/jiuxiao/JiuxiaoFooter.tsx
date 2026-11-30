// ============================================================
// 九霄中文网 1:1 复刻 — 页脚
// 与 jiuxiaozw.com 完全一致的 Tailwind 结构:
//   4 栏 grid (品牌简介 / 快速導航 / 分類瀏覽 / 友情鏈接) + 版权条
// ============================================================
'use client'

import { useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import { fetchCategories, fetchFooterLinks } from '../public/data'
import { usePublic } from '../public/ctx'
import { noop } from './tokens'
import type { FooterFriendLink } from '../public/data'

export function JiuxiaoFooter({ desktopOnly = false }: { desktopOnly?: boolean }) {
  const { site, navigate } = usePublic()
  const [cats, setCats] = useState<{ id: string; name: string }[]>([])
  const [friends, setFriends] = useState<FooterFriendLink[]>([])

  useEffect(() => {
    let alive = true
    fetchCategories().then((l) => { if (alive) setCats(l.slice(0, 18)) }).catch(() => {})
    fetchFooterLinks(false, site.id).then((d) => { if (alive && d) setFriends(d.friend.slice(0, 8)) }).catch(() => {})
    return () => { alive = false }
  }, [site.id])

  const go = (p: Parameters<ReturnType<typeof usePublic>['navigate']>[0]) => (e: React.MouseEvent) => {
    e.preventDefault()
    navigate(p)
  }

  return (
    <footer
      data-site-chrome="true"
      className={`${desktopOnly ? 'hidden md:block ' : ''}bg-white dark:bg-[#1a1a1a] border-t border-gray-200 dark:border-[#333] transition-colors duration-300 mt-auto`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-12">
        <div className="hidden md:grid md:grid-cols-4 gap-8">
          <div className="space-y-2 md:space-y-4">
            <h3 className="text-base md:text-lg font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">{site?.name || '九霄中文網'}</h3>
            <p data-site-description="true" className="text-sm text-gray-500 dark:text-gray-400 leading-relaxed md:max-w-xs">
              {site?.description || '精品小說免費在線閱讀。查看作品簡介、章節目錄和最新更新，通過熱門推薦與排行榜發現好書。'}
            </p>
          </div>
          <div className="hidden md:block space-y-4" data-nosnippet="true">
            <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 dark:text-gray-100">快速導航</h3>
            <ul className="space-y-2 text-sm text-gray-500 dark:text-gray-400">
              <li><a className="hover:text-blue-600 transition-colors" href="/" onClick={noop}>我的書架</a></li>
              <li><a className="hover:text-blue-600 transition-colors" href="/" onClick={go({ view: 'category', cat: '' })}>排行榜</a></li>
              <li><a className="hover:text-blue-600 transition-colors" href="/" onClick={go({ view: 'category', cat: '' })}>書單</a></li>
              <li><a className="hover:text-blue-600 transition-colors" href="/" onClick={go({ view: 'category', cat: '' })}>最近更新</a></li>
              <li><a className="hover:text-blue-600 transition-colors" href="/" onClick={go({ view: 'category', cat: '' })}>完本小說</a></li>
              <li><a className="hover:text-blue-600 transition-colors" href="/" onClick={noop}>創作管理</a></li>
              <li><a className="hover:text-blue-600 transition-colors" href="/" onClick={noop}>站點地圖</a></li>
            </ul>
          </div>
          <nav aria-label="分類瀏覽" className="hidden md:block space-y-2 md:space-y-4" data-nosnippet="true">
            <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 dark:text-gray-100">分類瀏覽</h3>
            <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-gray-500 dark:text-gray-400">
              {cats.map((c) => (
                <li key={c.id}>
                  <a className="hover:text-blue-600 transition-colors" href="/" onClick={go({ view: 'category', cat: c.name })}>{c.name}</a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="hidden md:block space-y-4" data-nosnippet="true">
            <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 dark:text-gray-100 flex items-center gap-2">
              友情鏈接 <Link2 size={14} aria-hidden />
            </h3>
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-gray-500 dark:text-gray-400">
              {friends.map((f) => (
                <a key={f.id} href={f.url} target="_blank" rel="nofollow noopener noreferrer" className="hover:text-blue-600 hover:underline transition-colors">
                  {f.name}
                </a>
              ))}
            </div>
          </div>
        </div>
        <div data-nosnippet="true" className="mt-0 md:mt-8 pt-2 md:pt-8 md:border-t md:border-gray-100 dark:md:border-[#333] flex flex-col md:flex-row justify-between items-center gap-2 md:gap-4">
          <div className="text-center md:text-left flex flex-col items-center md:items-start">
            <p className="text-[10px] md:text-xs text-gray-400">© {new Date().getFullYear()} {site?.name || '九霄中文網'}.</p>
            <p className="text-[10px] text-gray-400 md:text-gray-500 mt-1 max-w-md md:scale-90 md:origin-left text-center md:text-left">
              {site?.name || '九霄中文網'} - 專注極速閱讀體驗
            </p>
          </div>
          <nav aria-label="條款與政策" className="flex items-center gap-3 text-[11px] md:text-xs text-gray-400 md:text-gray-500">
            <a className="min-h-8 inline-flex items-center hover:text-blue-600 transition-colors" href="/" onClick={noop}>服務條款</a>
            <a className="min-h-8 inline-flex items-center hover:text-blue-600 transition-colors" href="/" onClick={noop}>隱私政策</a>
          </nav>
        </div>
      </div>
    </footer>
  )
}
