'use client'

// ============================================================
// AdSlot — 前台广告位渲染组件
// - 按槽位 id 拉取 /api/public/ads(加权随机), null 不渲染(零占位)
// - 尺寸约束: 容器 max-width = 槽位上限; 预留 aspect 盒子防 CLS;
//   图片按槽位上限 + 记录尺寸取小, object-fit cover 裁剪绝不撑破布局
// - code 型: 受信管理员录入的 HTML 片段原文渲染(与"仅受信管理员"语义一致)
// - 懒加载 + 视口外不请求(IntersectionObserver), 不拖慢首屏
// ============================================================
import { useEffect, useRef, useState } from 'react'
import { slotOf } from '@/lib/ad-slots'

export interface AdItem {
  id: string
  type: 'image' | 'code'
  content: string
  link: string
  width: number
  height: number
}

export function AdSlot({ slot, className = '' }: { slot: string; className?: string }) {
  const def = slotOf(slot)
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
      .then((j) => { if (alive && j?.ok) setAd(j.data as AdItem) })
      .catch(() => { /* 广告拉取失败静默(不影响正文) */ })
    return () => { alive = false }
  }, [shouldFetch, slot])

  if (!def) return null

  // 实际渲染尺寸: 记录尺寸与槽位上限取小(0 回退上限)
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
    inner = <div className="w-full overflow-hidden" dangerouslySetInnerHTML={{ __html: ad.content }} />
  }

  // 无广告 → 零占位(高度 0)
  if (!ad) {
    return <div ref={holderRef} className={`h-0 ${className}`} aria-hidden />
  }

  return (
    <div
      ref={holderRef}
      className={`mx-auto w-full max-w-full px-4 ${className}`}
      style={{ maxWidth: `${def.maxW}px` }}
      role="complementary"
      aria-label={`广告 · ${def.name}`}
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
