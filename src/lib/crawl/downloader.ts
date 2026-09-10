// ============================================================
// 小说TXT下载系统 — 混淆注入 / 广告插入 / 站点信息植入
// ============================================================
import { db } from '@/lib/db'
import { decodeEntitiesOnce } from './cleaner'
import { stripInteractiveContent } from './parser'
import { saveDownloadTxt, readChapterTxt, openDownloadTxtWriter } from './storage'

// P1-10(39-A #12): 全局并发下载限制 —— 原 generateBookTxt 无 per-user/per-process 并发
// 上限, 调用方(api/admin/downloads 路由)已有 MAX_CONCURRENT_DOWNLOAD_JOBS=3 的请求层闸门,
// 但 batch retry / regen / 未来其他调用方可能绕过该路由直接调用 generateBookTxt, 仍会并发
// 开启大量 fs writer 句柄, 触发 OS fd 上限(1024)与磁盘 IO 抖动。本模块级 sem 作 defense-in-
// depth, 与路由层 3 上限取 stricter(运行时同时活跃 ≤ min(3, 5) = 3, 路由层仍是绑定约束,
// 但绕过路由的调用方被本层 5 兜底)。等待队列 FIFO, 无超时(调用方 generateBookTxt 内部有
// 章节游标分页 break 出口, 不会无限阻塞)
const MAX_CONCURRENT_DOWNLOADS = 5
let activeDownloads = 0
const downloadWaiters: Array<() => void> = []

async function withDownloadLimit<T>(fn: () => Promise<T>): Promise<T> {
  while (activeDownloads >= MAX_CONCURRENT_DOWNLOADS) {
    await new Promise<void>((r) => downloadWaiters.push(r))
  }
  activeDownloads++
  try {
    return await fn()
  } finally {
    activeDownloads--
    const next = downloadWaiters.shift()
    if (next) next()
  }
}

export interface DownloadOptions {
  /** 插入站点信息(头/尾/章末) */
  siteInfo: boolean
  siteName?: string
  siteUrl?: string
  /** 插入广告文案 */
  insertAds: boolean
  ads?: string[]
  /** 每N章插入一次广告 */
  adInterval?: number
  /** 文本混淆 */
  obfuscate: boolean
  /** zero-width: 零宽字符 | homoglyph: 同形字 | punctuation: 标点扰动 */
  obfuscateMode?: 'zero-width' | 'homoglyph' | 'punctuation' | 'mixed'
  /** 混淆密度 0-1 */
  obfuscateDensity?: number
  /** 自定义头部模板 {book} {author} {site} */
  headerTemplate?: string
  footerTemplate?: string
  /** 章节间分隔符 */
  chapterGap?: string
}

export const DEFAULT_DOWNLOAD_OPTIONS: DownloadOptions = {
  siteInfo: true,
  insertAds: true,
  ads: ['本书由 {site} 收录整理，更多精彩好书请访问本站。', '记得收藏本书网址，防止迷路哦～'],
  adInterval: 10,
  obfuscate: true,
  obfuscateMode: 'zero-width',
  obfuscateDensity: 0.05,
  chapterGap: '\n\n',
  headerTemplate: '《{book}》\n作者：{author}\n来源：{site}\n\n简介：{intro}\n\n==================\n',
  footerTemplate: '\n==================\n全书完 —— 由 {site} 提供下载',
}

// ---------- 混淆 ----------
const ZW_CHARS = ['\u200b', '\u200c', '\u200d', '\u2060']
const HOMOGLYPHS: Record<string, string> = {
  '一': '㇐', '二': '㇑', '人': '𛲟', '于': '於', '今': '令', '门': '門', '间': '間',
  '东': '東', '车': '車', '长': '長', '见': '見', '说': '說', '请': '請', '读': '讀',
}

function obfuscateText(text: string, mode: string, density: number): string {
  if (!text) return text
  const d = Math.min(Math.max(density, 0), 0.3)
  let out = ''
  // 安全性说明: for...of 按码点迭代(代理对不会拆半); 同形字分支仅在 HOMOGLYPHS[ch] 命中
  // (键全为 BMP 字符)时才 slice(0,-1), 因此零宽插入/替换永远落在完整码点边界上, 不会产生乱码半字符
  for (const ch of text) {
    out += ch
    if (Math.random() < d) {
      switch (mode) {
        case 'zero-width':
          out += ZW_CHARS[Math.floor(Math.random() * ZW_CHARS.length)]
          break
        case 'homoglyph':
          if (HOMOGLYPHS[ch] && Math.random() < d * 8) out = out.slice(0, -1) + HOMOGLYPHS[ch]
          break
        case 'punctuation':
          // 修复: 原实现把 '，' 替换成同样的 '，'(无任何效果的空操作); 改为在标点后
          // 插入零宽字符 —— 不改变可见文本, 但同样扰动字符串指纹/复制比对
          if ('，。！？；：、'.includes(ch)) out += ZW_CHARS[Math.floor(Math.random() * ZW_CHARS.length)]
          break
        case 'mixed':
          if (Math.random() < 0.5) out += ZW_CHARS[Math.floor(Math.random() * ZW_CHARS.length)]
          else if (HOMOGLYPHS[ch] && Math.random() < 0.3) out = out.slice(0, -1) + HOMOGLYPHS[ch]
          break
      }
    }
  }
  return out
}

function stripHtmlToText(html: string): string {
  if (!html) return ''
  // P0-2(39-A #2): 先剥 script/style/noscript 内容 + HTML 注释 —— 原 `<[^>]+>` 仅剥标签不剥
  // 内容, `<script>alert('x')</script>` 残留 `alert('x')` 作为正文。共享 helper
  // stripInteractiveContent (parser.ts) 与 parser.applyTransform / cleaner.ts plainText 三处
  // 统一应用; 此处保留 downloader 特有的 br/p/div → \n 转换在预剥离之后(段落保留)
  const text = stripInteractiveContent(html)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  // qq-e2 修复: 实体改单遍解码(与 cleaner 主链同口径, decodeEntitiesOnce 共用) ——
  // 旧 replace 链 &amp; 规则先于 &lt;, "&amp;lt;" 被链式二次解码成 "<"(源站展示的
  // 转义字面量被吃掉); 单遍解码后恒保持字面量 "&lt;", 与浏览器展示语义一致
  return decodeEntitiesOnce(text)
}

/** html 内容转纯文本(章节存储可能是db的html或txt文件) */
async function chapterPlainText(ch: { content: string | null; filePath: string | null; storage: string; title: string }): Promise<string> {
  if (ch.storage === 'txt' && ch.filePath) {
    const raw = await readChapterTxt(ch.filePath)
    if (raw) {
      const lines = raw.split('\n')
      lines.splice(0, 1) // 去掉标题行
      return lines.join('\n').trim()
    }
    return ''
  }
  return stripHtmlToText(ch.content || '')
}

/** 生成整本书TXT
 *  gg-a 流式落盘改造: 原实现把全部 parts 在内存 join 后单次落盘(万章书数百 MB 峰值),
 *  改为 openDownloadTxtWriter 逐段 append 写盘 —— 组装语义(parts.join(chapterGap))与
 *  输出字节逐字节一致(verify-gg-a-txt-stream 以修前基准 diff 实证); 单章文本仍在内存
 *  逐章处理(与原实现相同), 全书级拼接峰值消除。中途失败 abort() 删除半成品,
 *  保持"失败即无成品文件"卫生语义
 *  kk-d 分卷结构: 章节携带 volume(kk-a 番茄规则提取)时, 在卷变化处插入独立卷标题行
 *  『══════ 卷名 ══════』(作为独立 part 参与流式 emit, 受 chapterGap 分隔; 卷行为结构性
 *  文本不做混淆, 空卷/旧书不插入 —— 输出与改前逐字节一致, verify-gg-a-txt-stream 回归保障) */
export async function generateBookTxt(
  bookId: string,
  optionsOverride: Partial<DownloadOptions>,
  defaultSiteName: string,
  defaultSiteUrl: string
): Promise<{ rel: string; size: number; chapters: number }> {
  // P1-10(39-A #12): 全局下载并发 sem 包裹 —— 限制同时开启的 fs writer 句柄数, 防绕过路由
  // 层闸门(batch retry / regen / 内部直调)的调用方触发 OS fd 上限与磁盘 IO 抖动
  return withDownloadLimit(async () => {
  // P0 OOM(26-C #2): 原 include: { chapters: { orderBy: { idx: 'asc' } } }} 一次性把
  // 全部章节含 content 字段(DB 模式正文 HTML, 万章书 avg 5KB/章 = 50MB 单本峰值)拉进内
  // 存, 几本并发下载即 OOM。改为: ① 仅取 book 本身(无 chapters 关联) ② 下方游标分页
  // take:100 流式处理, 每批进内存即写盘即释放, 全书内存峰值 ≈ 100 章 × 5KB ≈ 500KB。
  // 与原循环语义等价: 按 idx 升序遍历全部章节, 卷头判重/广告插入/混淆一致; 仅持有
  // 形态从"全量 array"改为"批次 array", 输出字节由 openDownloadTxtWriter 流式落盘
  // 逐段 append, 与改前 parts.join(chapterGap) 逐字节一致(verify-gg-a-txt-stream 同款保证)
  const book = await db.book.findUniqueOrThrow({
    where: { id: bookId },
  })
  const opts: DownloadOptions = { ...DEFAULT_DOWNLOAD_OPTIONS, ...optionsOverride }

  const siteName = opts.siteName || defaultSiteName || '小说站'
  const siteUrl = opts.siteUrl || defaultSiteUrl || ''
  const siteTag = siteUrl ? `${siteName}(${siteUrl})` : siteName

  const intro = stripHtmlToText(book.intro || '').split('\n')[0]?.slice(0, 200) || ''
  const header = (opts.headerTemplate || DEFAULT_DOWNLOAD_OPTIONS.headerTemplate!)
    .replaceAll('{book}', book.name)
    .replaceAll('{author}', book.author)
    .replaceAll('{site}', siteTag)
    .replaceAll('{intro}', intro)

  const siteInfoHeader = opts.siteInfo
    ? `【本书信息】\n书名：${book.name}\n作者：${book.author}\n分类：${book.status === 'completed' ? '完结' : '连载'}\n字数：约${Math.round(book.wordCount / 10000)}万字\n来源：${siteTag}\n\n==================\n`
    : ''

  let ads = (opts.ads || []).map((a) => a.replaceAll('{site}', siteTag).replaceAll('{book}', book.name).replaceAll('{author}', book.author))
  if (opts.insertAds && ads.length === 0) {
    ads = DEFAULT_DOWNLOAD_OPTIONS.ads!.map((a) => a.replaceAll('{site}', siteTag))
  }

  // adInterval 合法化: 仅接受正数, 否则回退默认 10。原 Math.max(1, opts.adInterval || 10)
  // 会把负数钳成 1 —— 反而变成"每章都插广告"的极端行为(比不设防更糟)
  const adEvery = typeof opts.adInterval === 'number' && Number.isFinite(opts.adInterval) && opts.adInterval > 0
    ? Math.floor(opts.adInterval)
    : 10

  const footer = (opts.footerTemplate || DEFAULT_DOWNLOAD_OPTIONS.footerTemplate!)
    .replaceAll('{site}', siteTag)
    .replaceAll('{book}', book.name)
    .replaceAll('{author}', book.author) // 修复: 尾部模板原先不支持 {author}/{intro}, 用户写了会残留原样字面量
    .replaceAll('{intro}', intro)

  // zz-d 修复(并发同书互踩): 文件名原为 book.name + Date.now(), 同一毫秒内并发生成同一本书
  // (双击连发/脚本重放; 并发上限为全局 3 而非按书去重) → downloadTxtTarget 产出同一路径,
  // fs.open('w') 两路句柄写同一文件互相截断/交错 → 成品损坏且两个任务均报 done。补进程内
  // 随机段消解毫秒碰撞(与封面命名 book_${Date.now()}_${random} 同款做法); 单发常规路径
  // 文件名仅多一段随机后缀, 读回走 job.filePath 不受影响
  //
  // P0(26-C #1 + #2): storage.openDownloadTxtWriter/saveDownloadTxt/saveCoverWebp 现加
  // isSafeId 守门(仅 [a-zA-Z0-9_-]{1,60}), book.name 可含中文/空格/标点会被拒。这里把
  // book.name 先剥成 ASCII slug(空则回退 book.id 即 cuid, 总能过 isSafeId), 拼上 Date.now()
  // 与随机段后长度 ≤ 30+1+13+1+5=50 < 60, 用户侧文件名仍含可读 ASCII 部分(中文书名无 ASCII
  // 字符时退化为 cuid_时间戳_随机, 仍唯一可识别, 与原"用户友好"语义在中文场景本就退化对齐)。
  const asciiSlug = (book.name || '').replace(/[^\w-]/g, '').slice(0, 30) || book.id
  const writer = await openDownloadTxtWriter(`${asciiSlug}_${Date.now()}_${Math.floor(Math.random() * 100000)}`)
  // emit ≡ parts.push: 首段直接写, 后续段先写分隔符再写段(≡ parts.join(gap) 的增量形态)
  const gap = opts.chapterGap || '\n\n'
  let first = true
  const emit = async (part: string) => {
    if (first) { first = false; await writer.write(part) }
    else { await writer.write(gap + part) }
  }

  // P0 OOM(26-C #2): totalChapters 在 try 块外声明以便 catch 后 return 仍能引用;
  // 游标 cursor 同理可在 try 内声明(catch 不引用, abort 不需要 cursor)
  let totalChapters = 0

  try {
    await emit(header)
    if (opts.siteInfo) await emit(siteInfoHeader)

    let count = 0
    // qq-e 修复: 卷头判重基准改为「上一个已输出卷头」而非「上一章卷名」——
    // 原实现 prevVolume 被空卷名章节无条件清零, 同卷章节间夹带未提卷的章节
    // (源站 volume 字段部分缺失/reorderToc 把无号章挂进卷组后 DB 卷名仍为空)时,
    // 后续同卷章每次都重发『══════ 卷名 ══════』, 万章书可产生几十个重复卷头。
    // lastEmittedVolume 语义: 空卷名不重置基准; 真正换卷(v2)/卷回归(v1)仍正确插头。
    let lastEmittedVolume = ''
    // P0 OOM(26-C #2): 游标分页流式遍历章节, 每批 100 章进内存即处理即释放
    let cursor: string | undefined
    while (true) {
      const batch = await db.chapter.findMany({
        where: { bookId },
        orderBy: { idx: 'asc' },
        take: 100,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        select: { id: true, idx: true, title: true, content: true, volume: true, filePath: true, storage: true, url: true },
      })
      if (batch.length === 0) break
      cursor = batch[batch.length - 1].id
      totalChapters += batch.length
      for (const ch of batch) {
        count++
        let text = await chapterPlainText(ch as any)
        if (!text) continue

        // 分卷结构: 卷变化处插入卷标题行(volume 为空不插, 仅对有正文的章节生效防孤儿卷头;
        // 空卷名不重置判重基准 —— 详见上方 qq-e 修复注释)
        const vol = (ch as { volume?: string }).volume || ''
        if (vol && vol !== lastEmittedVolume) {
          await emit(`══════ ${vol} ══════`)
          lastEmittedVolume = vol
        }

        if (opts.obfuscate) {
          text = obfuscateText(text, opts.obfuscateMode || 'zero-width', opts.obfuscateDensity ?? 0.05)
        }

        await emit(`\n${ch.title}\n\n${text}`)

        if (opts.siteInfo && count % 5 === 0) {
          await emit(`\n—— 本章节由 ${siteTag} 整理 ——`)
        }
        if (opts.insertAds && ads.length > 0 && count % adEvery === 0) {
          await emit(`\n\n【${ads[Math.floor(Math.random() * ads.length)]}】`)
        }
      }
      if (batch.length < 100) break
    }

    await emit(footer)
  } catch (e) {
    await writer.abort() // 半成品清理: 与原实现"失败即无文件"一致
    throw e
  }

  const { rel, size } = await writer.finish()
  return { rel, size, chapters: totalChapters }
  }) // withDownloadLimit
}
