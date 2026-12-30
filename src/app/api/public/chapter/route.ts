// 前台章节内容(阅读页)
// 支持 ?lang= 参数: zh-CN(默认简体) | zh-TW(繁体, OpenCC 即时转换) | en(英文, 查翻译缓存)
import { db } from '@/lib/db'
import { ok, fail } from '@/lib/api'
import { readChapterTxt } from '@/lib/crawl/storage'
import { withGuard, str, validateCuid } from '../../_lib/http'
import { toTraditionalText, toTraditionalHtml, getChapterTranslation, LANG_ZH_TW, LANG_EN } from '@/lib/translate'
import { encodeContent } from '@/lib/anti-crawl'

export async function GET(req: Request) {
  return withGuard(async () => {
    const url = new URL(req.url)
    const id = str(url.searchParams.get('id'), 64).trim()
    if (!id) return fail('缺少id')
    // 早退拒绝非 cuid 格式, 避免对随机串探测流量做 DB findUnique
    if (!validateCuid(id)) return fail('invalid id', 400)
    const lang = str(url.searchParams.get('lang'), 16).trim() || 'zh-CN'

    const ch = await db.chapter.findUnique({
      where: { id },
      // contentStatus 随响应下发: 前台对 truncated/failed/empty 章如实提示"内容不完整,
      // 等待增量续采补全"(采集端 checktxt 标记; blocked 章正文恒为空串, 同样落入提示)
      include: { book: { select: { id: true, name: true, author: true, status: true, keywords: true } } },
    })
    if (!ch) return fail('章节不存在', 404)

    let content = ch.content || ''
    if (ch.storage === 'txt' && ch.filePath) {
      const raw = await readChapterTxt(ch.filePath)
      if (raw) {
        content = raw.split('\n').slice(1).join('\n').trim()
        // 修复(存储型注入面): txt 文件内容是 htmlToPlainText 产物 —— 实体已解码, 源站
        // "&lt;img src=x onerror=…&gt;" 这类实体编码载荷在落盘时还原成标签字面量;
        // 此处按空行切段后 <p>${p}</p> 直拼, 前台 ReadView 检测到内容含 <p> 会原样
        // 放行 dangerouslySetInnerHTML → 字面量成为活动节点。段落内容先转义 & < >
        // 再包 <p>(与 ReadView 对无标签纯文本的转义分支同语义)
        content = content
          .split(/\n{2,}/)
          .map((p) => `<p>${p.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
          .join('')
      }
    }

    // 繁体即时转换(OpenCC, 标签外文本简→繁, 零延迟不入库)
    // 英文: 只读翻译缓存(后台采集时自动翻译入队), 不在前台按需翻译(太慢);
    //   缓存命中 → 返回英文; 未命中 → 返回原简体 + translated=false(前端提示"等待后台翻译")
    let chapterTitle = ch.title
    let bookName = ch.book.name
    let translated = false
    if (lang === LANG_ZH_TW) {
      content = toTraditionalHtml(content)
      chapterTitle = toTraditionalText(chapterTitle)
      bookName = toTraditionalText(bookName)
    } else if (lang === LANG_EN) {
      const tr = await getChapterTranslation(ch.bookId, ch.id)
      if (tr.content) {
        content = tr.content
        chapterTitle = tr.title || chapterTitle
        translated = true
      }
    }

    const [prev, next] = await Promise.all([
      db.chapter.findFirst({ where: { bookId: ch.bookId, idx: { lt: ch.idx } }, orderBy: { idx: 'desc' }, select: { id: true, title: true } }),
      db.chapter.findFirst({ where: { bookId: ch.bookId, idx: { gt: ch.idx } }, orderBy: { idx: 'asc' }, select: { id: true, title: true } }),
    ])

    return ok({
      chapter: {
        id: ch.id,
        idx: ch.idx,
        title: chapterTitle,
        // 反爬(差异化 aaawz 方案): 正文段落打乱 + XOR 密钥流 + base64, 密钥随响应下发;
        // 前端 fetchChapter 解码后渲染。爬虫直连 API 只能拿到乱序密文段, 需逆向 JS 还原
        ...(() => {
          const { enc, key } = encodeContent(content)
          return { contentEnc: enc, contentKey: key }
        })(),
        wordCount: ch.wordCount,
        storage: ch.storage,
        contentStatus: ch.contentStatus,
      },
      book: { ...ch.book, name: bookName },
      prev,
      next,
      lang,
      translated,
    })
  })
}
