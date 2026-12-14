// ============================================================
// 久久小说下载网(www.ijjxsxzw.com) 1:1 复刻 — 页脚
// 结构/class 名与源站实测一致: footer.foot(简介/帮助/版权/地图/友链/留言 + 版权行 + 免责行)。
// 由 IjjLayout 渲染在 div.wrap 内(目录页/正文页无此页脚, 源站同款)。
// ============================================================
'use client'

import { usePublic } from '../public/ctx'

export function IjjFooter() {
  const { site, navigate } = usePublic()
  const no = (e: React.MouseEvent) => e.preventDefault()
  const home = (e: React.MouseEvent) => { e.preventDefault(); navigate({ view: 'home' }) }
  const name = site.title || site.name
  return (
    <footer className="foot">
      <a href="#" onClick={home}>网站简介</a>
      {' · '}
      <a href="#" onClick={home}>网站帮助</a>
      {' · '}
      <a href="#" onClick={no}>版权声明</a>
      {' · '}
      <a href="/sitemap.xml" target="_blank" rel="noopener">网站地图</a>
      {' · '}
      <a href="#" onClick={no}>友情链接</a>
      {' · '}
      <a href="#" onClick={no}>留言建议</a>
      <br />
      Copyright © {name} All Rights Reserved
      <br />
      本站所有小说电子书均系网友上传，仅供书友之间免费在线阅读与下载预览！
    </footer>
  )
}
