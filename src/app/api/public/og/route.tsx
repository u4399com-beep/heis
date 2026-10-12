// ============================================================
// 公共前台 OG image 动态生成 (Task 23-B / 21-A finding #23)
// 用 next/og 的 ImageResponse 按 bookId / siteId 渲染 1200x630 社交预览图
//   - GET ?type=book&id=<bookId>[&site=<siteId>] → 书籍 OG 图(书名+作者+站点名+主题色)
//   - GET ?type=home&site=<siteId>                → 站点级 OG 图(站名+标语+主题色)
// 无 cover 的书籍分享时也能拿到预览图; home/search/category/keyword 视图同样可用
// 注意: page.tsx (generateMetadata) 由 af round 拥有, 本轮不动; 后续 round 在该
//       路由的 openGraph.images / twitter.images 中引用本路由即可生效
// ============================================================
import { ImageResponse } from 'next/og'
import { readFileSync } from 'node:fs'
import { db } from '@/lib/db'
import { getTheme, type ThemeDef } from '@/lib/crawl/themes'
import { validateCuid } from '../../_lib/http'

// prisma(SQLite)需 nodejs runtime; edge 不支持
export const runtime = 'nodejs'
// ISR: 渲染结果缓存 5 分钟(数据库变更可及时反映, 同时避免每请求都做字体加载+DB 查询)
export const revalidate = 300

// 字体候选路径: 优先 LXGW WenKai(中文字形最美), 找不到则回退 Noto Sans CJK(Debian/Ubuntu 常见),
// 都没有就放弃字体 → satori 退回默认字体(可能渲染中文为 tofu, 但至少不会 crash 500)
const FONT_PATHS = [
  '/usr/share/fonts/truetype/lxgw-wenkai/LXGWWenKai-Regular.ttf',
  '/usr/share/fonts/lxgw-wenkai/LXGWWenKai-Regular.ttf',
  '/usr/share/fonts/truetype/noto-cjk/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
]

// 模块级单例: 字体仅加载一次, 后续请求直接复用 ArrayBuffer
// LXGW WenKai 是中文字体, satori 默认会从 Google Fonts CDN 拉 Noto Sans, 沙箱无外网 → 必须本地喂字体
let FONT_DATA: ArrayBuffer | null = null
let FONT_LOAD_TRIED = false
function getFontData(): ArrayBuffer | null {
  if (FONT_LOAD_TRIED) return FONT_DATA
  FONT_LOAD_TRIED = true
  for (const p of FONT_PATHS) {
    try {
      const buf = readFileSync(p)
      // Buffer 是 Uint8Array 子类, satori 接受 ArrayBuffer; 取底层 slice 避免被 GC 后失效
      FONT_DATA = buf.buffer.slice(
        buf.byteOffset,
        buf.byteOffset + buf.byteLength
      ) as ArrayBuffer
      return FONT_DATA
    } catch {
      // 该路径不存在 → 继续尝试下一个候选
    }
  }
  FONT_DATA = null
  return null
}

const DEFAULT_THEME: ThemeDef = getTheme('aurora')

interface ResolvedSite {
  theme: ThemeDef
  name: string
  tagline: string
}

/** 解析站点 → (主题 + 站名 + 标语); 缺省回退到 isDefault 站, 再退到 aurora + 通用名 */
async function resolveSite(siteId: string | null): Promise<ResolvedSite> {
  if (siteId && validateCuid(siteId)) {
    const s = await db.site.findUnique({
      where: { id: siteId },
      select: { name: true, description: true, title: true, keywords: true, themeId: true },
    })
    if (s) {
      return {
        theme: getTheme(s.themeId),
        name: s.name,
        tagline: s.description || s.title || s.keywords || '',
      }
    }
  }
  const def = await db.site.findFirst({
    where: { isDefault: true, status: true },
    select: { name: true, description: true, title: true, keywords: true, themeId: true },
  })
  if (def) {
    return {
      theme: getTheme(def.themeId),
      name: def.name,
      tagline: def.description || def.title || def.keywords || '',
    }
  }
  // 数据库空表(未初始化) → 兜底通用名 + 默认主题
  return { theme: DEFAULT_THEME, name: '小说站', tagline: '免费在线阅读' }
}

/** 解析书籍; 严格 CUID 校验防随机串探测流量打 DB */
async function resolveBook(bookId: string | null) {
  if (!bookId || !validateCuid(bookId)) return null
  return await db.book.findUnique({
    where: { id: bookId },
    select: { name: true, author: true },
  })
}

function truncate(s: string, n: number): string {
  // 中文按 codepoint 计数, 避免把 surrogate pair 拆半
  const cp = Array.from(s)
  return cp.length > n ? cp.slice(0, n - 1).join('') + '…' : s
}

export async function GET(req: Request) {
  const url = new URL(req.url)
  const type = url.searchParams.get('type') === 'book' ? 'book' : 'home'
  const id = url.searchParams.get('id')
  const siteId = url.searchParams.get('site')

  const [site, book] = await Promise.all([
    resolveSite(siteId),
    type === 'book' ? resolveBook(id) : Promise.resolve(null),
  ])

  let title: string
  let subtitle: string
  if (book) {
    title = truncate(book.name, 22)
    subtitle = book.author && book.author !== '佚名' ? truncate(`作者：${book.author}`, 36) : ''
  } else {
    title = truncate(site.name, 18)
    subtitle = truncate(site.tagline, 44)
  }

  const theme = site.theme
  const isDark = theme.dark
  const primary = theme.vars.primary
  const bg = isDark ? '#0a0a0f' : '#ffffff'
  const text = isDark ? '#fafafa' : '#0a0a0a'
  const muted = isDark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.55)'

  const fontData = getFontData()
  const fonts = fontData
    ? [{ name: 'LXGW', data: fontData, weight: 400 as const, style: 'normal' as const }]
    : undefined

  try {
    return new ImageResponse(
      (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            background: bg,
            padding: '64px 80px',
            fontFamily: fonts ? 'LXGW' : 'system-ui, sans-serif',
          }}
        >
          {/* 顶部主题色短杠 — 标识站点品牌色 */}
          <div
            style={{
              display: 'flex',
              height: 8,
              width: 120,
              background: primary,
              marginBottom: 48,
              borderRadius: 4,
            }}
          />
          {/* 主标题 */}
          <div
            style={{
              display: 'flex',
              fontSize: 76,
              fontWeight: 700,
              color: text,
              lineHeight: 1.1,
              letterSpacing: -1,
            }}
          >
            {title}
          </div>
          {/* 副标题(作者 or 标语) */}
          {subtitle ? (
            <div
              style={{
                display: 'flex',
                fontSize: 36,
                color: muted,
                marginTop: 24,
                lineHeight: 1.3,
              }}
            >
              {subtitle}
            </div>
          ) : null}
          {/* 弹性间隔 */}
          <div style={{ display: 'flex', flex: 1 }} />
          {/* 页脚站点名 + 圆点 */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              fontSize: 28,
              color: primary,
            }}
          >
            <div
              style={{
                display: 'flex',
                width: 14,
                height: 14,
                background: primary,
                marginRight: 16,
                borderRadius: 999,
              }}
            />
            {truncate(site.name, 28)}
          </div>
        </div>
      ),
      {
        width: 1200,
        height: 630,
        fonts,
        headers: {
          'Content-Type': 'image/png',
          'Cache-Control': 'public, max-age=86400, s-maxage=86400',
          'X-Content-Type-Options': 'nosniff',
        },
      }
    )
  } catch (e) {
    // 字体加载/渲染失败 → 返回 1x1 透明 PNG, 不让 OG 链接 500 影响社交分享
    console.error('[og] render failed:', (e as Error)?.message)
    return new Response(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64'
      ),
      {
        status: 200,
        headers: {
          'Content-Type': 'image/png',
          'Cache-Control': 'public, max-age=60',
          'X-Content-Type-Options': 'nosniff',
        },
      }
    )
  }
}
