'use client'

// ============================================================
// AdSlot — 前台广告位渲染组件
// - 按槽位 id 拉取 /api/public/ads(加权随机); 无广告/未投放 → 招租占位图
//   (占位图 = 本地 SVG data URI, 标注槽位名与尺寸, 零网络请求; 进入视口才拉真广告)
// - 尺寸约束: 容器 max-width = 槽位上限; 图片按槽位上限 + 记录尺寸取小,
//   object-fit cover 裁剪绝不撑破布局
// - code 型: 受信管理员录入的 HTML/JS 片段原文渲染(与"仅受信管理员"语义一致);
//   <script> 经 innerHTML 插入不会执行, 挂载后逐个重建为可执行脚本节点 —— 全部
//   广告位因此均支持 JS 代码(联盟广告/统计代码等)
// - 懒加载 + 视口外不请求(IntersectionObserver), 不拖慢首屏
// ============================================================
import { useEffect, useRef, useState } from 'react'
import { slotOf, type AdSlotDef } from '@/lib/ad-slots'
import { usePublicOptional } from './ctx'

export interface AdItem {
  id: string
  type: 'image' | 'code'
  content: string
  link: string
  width: number
  height: number
}

/** XML 文本转义(SVG 内嵌槽位名等文案用) */
function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 占位图(SVG data URI): 主题化配色(跟随当前前台主题 vars, 无上下文回退中性灰),
 * 标注「广告位招租」+ 槽位名 + 尺寸上限。纯函数(配色由调用方自上下文取出传入)。
 */
function placeholderSrc(def: AdSlotDef, dark: boolean, vars?: { surfaceAlt: string; border: string; text: string; textMuted: string }): string {
  const bg = vars?.surfaceAlt || (dark ? '#26262b' : '#f4f4f5')
  const line = vars?.border || (dark ? '#3f3f46' : '#d4d4d8')
  const ink = vars?.text || (dark ? '#e4e4e7' : '#3f3f46')
  const muted = vars?.textMuted || (dark ? '#a1a1aa' : '#71717a')
  const w = def.maxW
  const h = Math.max(64, Math.min(def.maxH, Math.round(def.maxH / 2)))
  const cx = w / 2
  const family = "system-ui,-apple-system,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif"
  // 三行文案(主标/槽位名/建议尺寸)自适应字号: 保证在窄竖幅(360px)也不溢出裁边
  const fs1 = Math.max(13, Math.round(h * 0.16))
  const nameFs = Math.min(Math.max(10, Math.round(h * 0.088)), Math.floor((w - 32) / Math.max(6, def.name.length)))
  const fs3 = Math.min(Math.max(9, Math.round(h * 0.075)), Math.floor((w - 32) / 16))
  const y1 = h / 2 - Math.round(h * 0.13)
  const y2 = h / 2 + 4
  const y3 = h / 2 + Math.round(h * 0.17)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="10" fill="${bg}" stroke="${line}" stroke-width="1.5" stroke-dasharray="7 5"/>` +
    `<text x="${cx}" y="${y1}" text-anchor="middle" font-family="${family}" font-size="${fs1}" font-weight="600" fill="${ink}" letter-spacing="2">广告位招租</text>` +
    `<text x="${cx}" y="${y2}" text-anchor="middle" font-family="${family}" font-size="${nameFs}" fill="${muted}">${escapeXml(def.name)}</text>` +
    `<text x="${cx}" y="${y3}" text-anchor="middle" font-family="${family}" font-size="${fs3}" fill="${muted}">建议尺寸 ${def.maxW}×${def.maxH}</text>` +
    `</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export function AdSlot({ slot, className = '' }: { slot: string; className?: string }) {
  const def = slotOf(slot)
  const ctx = usePublicOptional()
  const dark = !!ctx?.theme.dark
  const holderRef = useRef<HTMLDivElement | null>(null)
  const [ad, setAd] = useState<AdItem | null>(null)
  const [visible, setVisible] = useState(false)

  // 视口进入才请求(懒加载)
  useEffect(() => {
    const el = holderRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisible(true)
        io.disconnect()
      }
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // 无 IntersectionObserver 的环境(SSR 首帧)直接请求
  const shouldFetch = visible || typeof IntersectionObserver === 'undefined'

  useEffect(() => {
    if (!shouldFetch) return
    let alive = true
    fetch(`/api/public/ads?slot=${encodeURIComponent(slot)}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => { if (alive && j?.ok) setAd((j.data || null) as AdItem | null) })
      .catch(() => { /* 广告拉取失败静默 → 保持占位图 */ })
    return () => { alive = false }
  }, [shouldFetch, slot])

  // code 型广告: HTML/JS 片段注入 + <script> 重执行 —— 全部广告位均支持 JS 代码(联盟广告/统计代码等)。
  // ① 注入走 ref+effect 而非 dangerouslySetInnerHTML: 阅读页滚动会高频重渲染父级,
  //    后者在部分 React 提交路径下会重写 innerHTML, 丢失脚本执行后的 DOM 改写;
  //    ref 容器的子树 React 不参与 diff, 注入一次后稳定留存。
  // ② innerHTML 插入的 <script> 节点浏览器规范不执行, 逐个重建为新建 script 节点
  //    (src 型按属性重建, 内联型搬 text)后才真正运行。
  const codeRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = codeRef.current
    if (!el || !ad || ad.type !== 'code') return
    el.innerHTML = ad.content
    for (const old of Array.from(el.querySelectorAll('script'))) {
      const s = document.createElement('script')
      for (const attr of Array.from(old.attributes)) s.setAttribute(attr.name, attr.value)
      s.text = old.textContent || ''
      old.replaceWith(s)
    }
  }, [ad])

  if (!def) return null
  const vars = ctx?.theme.vars

  // 实际渲染尺寸: 记录尺寸与槽位上限取小(0 回退上限/半高)
  const w = Math.min(ad?.width || def.maxW, def.maxW)
  const h = Math.min(ad?.height || Math.round(def.maxH / 2), def.maxH)

  let inner: React.ReactNode = null
  if (ad?.type === 'image' && ad.content) {
    const img = (
      <img
        src={ad.content}
        alt={def.name}
        loading="lazy"
        decoding="async"
        style={{ maxWidth: `${w}px`, maxHeight: `${h}px`, aspectRatio: `${w} / ${h}` }}
        className="h-auto w-full object-cover"
      />
    )
    inner = ad.link ? (
      <a href={ad.link} target="_blank" rel="noopener noreferrer sponsored nofollow" className="block w-full">
        {img}
      </a>
    ) : (
      <div className="w-full">{img}</div>
    )
  } else if (ad?.type === 'code' && ad.content) {
    // 子树由上方 effect 全权管理(innerHTML + script 重执行), React 不带 dangerouslySetInnerHTML
    inner = <div ref={codeRef} className="w-full overflow-hidden" />
  }

  // 无广告/未投放 → 招租占位图(本地 SVG, 标注槽位名与建议尺寸; 高度预留防 CLS)
  if (!ad || !inner) {
    return (
      <div
        ref={holderRef}
        className={`mx-auto w-full max-w-full px-4 ${className}`}
        style={{ maxWidth: `${def.maxW}px` }}
        role="complementary"
        aria-label={`广告位 · ${def.name}(待投放)`}
        data-ad-state="placeholder"
      >
        <div className="relative overflow-hidden rounded-lg">
          <img
            src={placeholderSrc(def, dark, vars)}
            alt={`广告位招租 · ${def.name}`}
            width={def.maxW}
            height={Math.max(64, Math.min(def.maxH, Math.round(def.maxH / 2)))}
            loading="lazy"
            decoding="async"
            className="h-auto w-full object-cover"
          />
          <span className="absolute bottom-0.5 right-1 select-none bg-black/40 px-1 text-[9px] leading-3 text-white/70">
            广告
          </span>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={holderRef}
      className={`mx-auto w-full max-w-full px-4 ${className}`}
      style={{ maxWidth: `${def.maxW}px` }}
      role="complementary"
      aria-label={`广告 · ${def.name}`}
      data-ad-state="active"
    >
      <div className="relative overflow-hidden rounded-lg" style={{ maxHeight: `${h}px` }}>
        {inner}
        <span className="absolute bottom-0.5 right-1 select-none bg-black/40 px-1 text-[9px] leading-3 text-white/70">
          广告
        </span>
      </div>
    </div>
  )
}
