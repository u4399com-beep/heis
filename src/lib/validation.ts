// ============================================================
// 表单校验 zod schemas — 5 个 admin 表单 + 设置面板共用
// 客户端预检, 阻断非法提交 + 友好中文 toast; 服务端另有独立校验
// ============================================================
import { z } from 'zod'

/** 与 src/app/api/admin/sites/route.ts 的 DOMAIN_RE 语义保持一致 */
const DOMAIN_REGEX =
  /^(localhost(:\d{1,5})?|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?)$/

/** ICBM 坐标: 经度,纬度 (允许负值, 4-6 位小数) */
const ICBM_REGEX = /^-?\d{1,3}\.\d+,-?\d{1,3}\.\d+$/

// ---------------- 书籍 (手动新增对话框) ----------------
export const createBookSchema = z.object({
  name: z.string().trim().min(1, '书名必填').max(200, '书名最多 200 字'),
  author: z.string().max(100, '作者最多 100 字').optional().or(z.literal('')),
  categoryName: z.string().max(50, '分类名最多 50 字').optional().or(z.literal('')),
  keywords: z.string().max(500, '关键词最多 500 字').optional().or(z.literal('')),
  cover: z
    .string()
    .url('封面 URL 格式错误')
    .max(2000, '封面 URL 过长')
    .optional()
    .or(z.literal('')),
  intro: z.string().max(2000, '简介最多 2000 字').optional().or(z.literal('')),
  status: z.enum(['unknown', 'ongoing', 'completed']).optional(),
  storageMode: z.enum(['db', 'txt']).optional(),
})
export type CreateBookInput = z.infer<typeof createBookSchema>

// ---------------- 分类 (新建/编辑) ----------------
export const createCategorySchema = z.object({
  name: z.string().trim().min(1, '分类名必填').max(50, '分类名最多 50 字'),
  sortOrder: z.number().int().min(0, '排序值非法').max(10000, '排序值过大').optional(),
})
export type CreateCategoryInput = z.infer<typeof createCategorySchema>

// ---------------- 站点 (新建/编辑) ----------------
export const createSiteSchema = z.object({
  name: z.string().trim().min(1, '站点名必填').max(100, '站点名最多 100 字'),
  domain: z
    .string()
    .trim()
    .min(1, '域名必填')
    .max(253, '域名最多 253 字')
    .regex(DOMAIN_REGEX, '域名格式非法(例: www.example.com 或 localhost:3000)')
    .toLowerCase(),
  themeId: z.string().max(50, '主题 ID 过长').optional(),
  title: z.string().max(200, 'SEO 标题最多 200 字').optional().or(z.literal('')),
  description: z.string().max(500, 'SEO 描述最多 500 字').optional().or(z.literal('')),
  keywords: z.string().max(500, 'SEO 关键词最多 500 字').optional().or(z.literal('')),
  icbm: z
    .string()
    .max(50, 'ICBM 坐标过长')
    .regex(ICBM_REGEX, 'ICBM 坐标格式错误(例: 35.86166,104.195397)')
    .optional()
    .or(z.literal('')),
  geoRegion: z.string().max(10, 'geo.region 最多 10 字').optional().or(z.literal('')),
  geoPlacename: z.string().max(50, 'geo.placename 最多 50 字').optional().or(z.literal('')),
  offset: z.number().int().min(0, '偏移量不能小于 0').max(10000, '偏移量最大 10000').optional(),
  isDefault: z.boolean().optional(),
  status: z.boolean().optional(),
  inLinkWheel: z.boolean().optional(),
  // 伪静态风格 id(12 种注册表; 具体白名单由 API 侧 normalizeStyleId 归一, 此处仅限长)
  pseudoStatic: z.string().trim().max(30, '伪静态规则 ID 过长').optional().or(z.literal('')),
  // 前台预设语种(白名单由 API 侧 parsePublicLang 归一, 此处仅限长)
  lang: z.string().trim().max(10, '语种代码过长').optional().or(z.literal('')),
})
export type CreateSiteInput = z.infer<typeof createSiteSchema>

// ---------------- 友链 (新建/编辑) ----------------
// url 接受 http(s) 全 URL 或裸域名 (后者保存前由调用方补 https://);
// 拒绝 javascript: / ftp: / data: 等非 http(s) scheme
const HTTP_URL_OR_BARE_DOMAIN = (v: string) => {
  if (!v) return false
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v)
      return u.protocol === 'http:' || u.protocol === 'https:'
    } catch {
      return false
    }
  }
  // 裸域名: example.com / www.example.com[:port][/path]
  return (
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?(\/.*)?$/i.test(v) ||
    /^localhost(:\d{1,5})?(\/.*)?$/i.test(v)
  )
}

export const createLinkSchema = z.object({
  name: z.string().trim().min(1, '名称必填').max(100, '名称最多 100 字'),
  url: z
    .string()
    .trim()
    .min(1, '链接地址必填')
    .max(2000, '链接地址过长')
    .refine(HTTP_URL_OR_BARE_DOMAIN, '链接地址非法(仅支持 http/https)'),
  logo: z.string().max(2000, 'logo 地址过长').optional().or(z.literal('')),
  sortOrder: z.number().int().min(0, '排序值非法').max(99_999, '排序值过大').optional(),
  enabled: z.boolean().optional(),
})
export type CreateLinkInput = z.infer<typeof createLinkSchema>

// ---------------- 设置 — 下载默认站点信息 ----------------
export const settingsSchema = z.object({
  siteUrl: z
    .string()
    .max(253, '站点地址最多 253 字')
    .refine((v) => {
      if (!v) return true
      // 仅放行 http(s) + 裸域名(补 https 后再校验)
      if (/^https?:\/\//i.test(v)) {
        try {
          const u = new URL(v)
          return u.protocol === 'http:' || u.protocol === 'https:'
        } catch {
          return false
        }
      }
      // 裸域名: example.com / www.example.com[:port]
      return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/i.test(v) ||
        /^localhost(:\d{1,5})?$/i.test(v)
    }, '站点地址格式错误(仅支持 http/https 或裸域名)')
    .optional()
    .or(z.literal('')),
  siteName: z.string().max(100, '站点名称最多 100 字').optional().or(z.literal('')),
})
export type SettingsInput = z.infer<typeof settingsSchema>

/**
 * 通用安全解析: 返回第一个错误消息 (无错时返回 undefined)
 * 供各 admin 表单 save() 内一次性预检, 通过 toast.error 弹出.
 */
export function firstZodError<T>(result: { success: true; data: T } | { success: false; error: z.ZodError }): string | undefined {
  if (result.success) return undefined
  return result.error.issues[0]?.message || '输入有误, 请检查'
}
