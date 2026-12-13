// ============================================================
// 内容清洗系统 — 广告清洗 / HTML标签规范 / 段落规整 / 繁体→简体 / 字体反爬还原
// 适用于 书籍信息 / 章节目录 / 章节内容
// ============================================================
import * as cheerio from 'cheerio'
import * as OpenCC from 'opencc-js'
import { type CleanConfig, DEFAULT_CLEAN_CONFIG } from './types'
import { stripInteractiveContent } from './parser'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// ---------- 字体反爬还原(对标 aaawz.cc 字形交换) ----------
// 源站(如 aaawz.cc)用自定义字体把字符的字形换成真实字: 字符"蛐"的字形画"分",
// 采集到的文本是字符码("蛐"), 需用字体 cmap 映射还原真实字("分")。
// 映射表两种来源:
//   1. 静态文件: rule.clean.fontMapFile 配置的 JSON(码点hex→真实字码点),
//      由 scripts/gen-aaawz-font-map.py 用字形级联匹配生成(进程内缓存避免逐章读盘)
//   2. 动态表(优先): aaawz 字体随会话轮换, runner 采集目录时从 API 响应提取
//      font.url 后由 src/lib/crawl/fontmap.ts ensureFontMap() 按字体 URL 动态
//      生成/缓存, 以 CleanConfig.fontMapData(运行时 Map, 不经 JSON 序列化)
//      注入 —— 优先于静态文件, 会话轮换后映射始终与当前渲染字体一致
const fontMapCache = new Map<string, Map<number, number>>()
function loadFontMap(file: string): Map<number, number> | null {
  const hit = fontMapCache.get(file)
  if (hit) return hit
  try {
    const raw = readFileSync(resolve(process.cwd(), file), 'utf8')
    const obj = JSON.parse(raw) as Record<string, number>
    const m = new Map<number, number>()
    for (const k of Object.keys(obj)) m.set(parseInt(k, 16), obj[k])
    fontMapCache.set(file, m)
    return m
  } catch {
    return null
  }
}
/** 字体映射还原: 字符码→真实字(映射表未收录的字符原样保留)
 *  fontMapData(动态表)优先于 fontMapFile(静态文件) */
export function applyFontMap(text: string, cfgOverride?: Partial<CleanConfig>): string {
  if (!text) return text
  const dyn = cfgOverride?.fontMapData
  if (dyn && dyn.size > 0) {
    let out = ''
    for (const ch of text) {
      const cp = ch.codePointAt(0)!
      const real = dyn.get(cp)
      out += real !== undefined ? String.fromCodePoint(real) : ch
    }
    return out
  }
  const file = cfgOverride?.fontMapFile
  if (!file) return text
  const m = loadFontMap(file)
  if (!m) return text
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    const real = m.get(cp)
    out += real !== undefined ? String.fromCodePoint(real) : ch
  }
  return out
}

// ---------- 繁体→简体转换(OpenCC, 采集源为繁体时自动启用) ----------
// 设计: 逐段检测"繁体独有字"命中才触发转换 —— 简体源站零误转, 繁体源站任意段落必然
// 高频命中。转换用 OpenCC 词组级词典(t→cn), 对已是简体的词组(如「乾隆」「乾坤」)有
// 短语保护, 不会误改。
// 强信号集: 差异字中再过滤掉"同形归并字"(t2s 会改写但 s2t 不回环的字, 如 乾→干/
// 係→系/唸→念 共 281 个) —— 这些字在规范简体中合法存在(乾隆/乾县/乾坤), 却会被
// OpenCC 字符级归并, 若作为触发信号则简体文本被误转换(乾县→干县)。过滤法: 双向回环
// 检测 s2t(t2s(ch))===ch 的字才是繁体特有字(書→书→書 ✓; 乾→干→幹 ✗ 被排除)。
// 注意: 转换只做单遍(不做不动点迭代) —— 含「乾」的文本(乾县/乾清宫等非词组保护词)
// 第二遍会被继续转成「干县」, 单遍语义下第一遍保留的写法才是正确结果(繁体源 乾縣→乾县)。
type T2SConv = (s: string) => string
interface T2SState {
  conv: T2SConv
  /** 简体→繁体反向转换器: 仅供构建强信号集(同形归并字回环过滤)用 */
  convBack?: T2SConv
  /** 繁体特有字强信号集: 全 CJK 区逐字符过转换器, t2s 有变化且 s2t 回环一致(即该字
   * 不会以简体身份出现)的字。简体文本含这些字才视为繁体源; 同形归并字(乾/係/唸…)被
   * 排除在外, 简体正文/书名含它们零误触发 */
  diffSet: Set<string>
}
// 挂 globalThis 防 dev 热更新每轮模块重求值都重建转换器+差异字集(实测构建约 70ms,
// 且 HMR 多实例下重复驻留词典内存); 与 hostGates/__novelHostGate_v1 同款做法。
// v2: diffSet 语义收紧(同形归并字排除), 键升级防热重载复用旧全量集合
const globalForT2S = globalThis as unknown as { __novelT2S_v2?: T2SState | null }

/** 强信号差异字集构建: CJK扩展A + 基本区 + 兼容表意文字, 分块以换行分隔逐字转换防词组跨界合并。
 * 行数不变式断言: 输出若与输入行数不齐(词组词典跨行合并/吞行), 该块降级逐字转换兜底,
 * 保证差异字集不错位漏字。t2s 变化的字再做 s2t 回环检查(排除同形归并字) */
function buildDiffCharSet(conv: T2SConv, convBack: T2SConv): Set<string> {
  const set = new Set<string>()
  const chars: string[] = []
  for (let cp = 0x3400; cp <= 0x9fff; cp++) chars.push(String.fromCodePoint(cp))
  for (let cp = 0xf900; cp <= 0xfa6f; cp++) chars.push(String.fromCodePoint(cp))
  const CHUNK = 500
  for (let i = 0; i < chars.length; i += CHUNK) {
    const chunk = chars.slice(i, i + CHUNK)
    let out: string[] | null = null
    try {
      const joined = conv(chunk.join('\n')).split('\n')
      if (joined.length === chunk.length) out = joined
    } catch { /* 该块降级逐字 */ }
    for (let j = 0; j < chunk.length; j++) {
      const ch = chunk[j]
      const converted = out ? out[j] : conv(ch)
      if (converted === ch) continue
      // 同形归并字过滤: s2t(t2s(ch)) 回环不到原字的(乾→干→幹), 说明该字在规范简体中
      // 合法存在(乾隆/乾坤), 不作为繁体触发信号 —— 否则简体文本被误转换
      try {
        if (convBack(converted) !== ch) continue
      } catch { /* 反向转换异常: 保守收录(旧行为) */ }
      set.add(ch)
    }
  }
  return set
}

/** 惰性初始化(每进程最多构建一次, 失败标记 null 不再重试) */
function ensureT2S(): T2SState | null {
  if (globalForT2S.__novelT2S_v2 !== undefined) return globalForT2S.__novelT2S_v2
  try {
    const conv = OpenCC.Converter({ from: 't', to: 'cn' }) as T2SConv
    const convBack = OpenCC.Converter({ from: 'cn', to: 't' }) as T2SConv
    globalForT2S.__novelT2S_v2 = { conv, convBack, diffSet: buildDiffCharSet(conv, convBack) }
  } catch {
    globalForT2S.__novelT2S_v2 = null
  }
  return globalForT2S.__novelT2S_v2
}

/** 文本是否含繁体特有字(强信号) */
function hasVariantChinese(text: string, st: T2SState): boolean {
  if (!text) return false
  for (const ch of text) if (st.diffSet.has(ch)) return true
  return false
}

/** 繁体→简体(纯文本); 简体/无CJK文本原样返回; 空值安全 */
export function t2sText(text: string | undefined | null): string {
  if (!text) return ''
  const st = ensureT2S()
  if (!st) return text
  if (!hasVariantChinese(text, st)) return text
  return st.conv(text)
}

/** 标签段匹配(用于 t2sHtml 拆分): 收窄为 <[a-zA-Z/! 开头 —— 文本中的裸 "<"(如 "1 < 2")
 *  后跟非标签字符时, 宽松版 <[^>]*> 会一路吞到下一个真正的 ">" 为止, 把中间的繁体文本
 *  并进"标签"段漏转换(htmlparser2 对裸 < 按文本解析, 收窄后两侧行为一致)。
 *  注释/CDATA 整段按标签跳过不转换(均不进渲染文本, 无碍) */
const T2S_TAG_SPLIT = /(<[a-zA-Z/!][^>]*>)/g

/** HTML 繁体→简体: 仅转换标签外文本段(标签/属性名不动; 早期转换让后续广告正则/导航词
 *  匹配都在简体上进行)。split 捕获组保证标签恒落在奇数下标, 文本段按下标奇偶精确区分。
 *  供采集管线与后台存量数据批量繁转简共用; 检测未命中时原样返回(简体内容零开销) */
export function t2sHtml(html: string): string {
  if (!html) return html
  const st = ensureT2S()
  if (!st) return html
  // 快速预检: 剥标签后的可见文本无差异字则整段跳过(纯ASCII/简体页零开销)
  if (!hasVariantChinese(html.replace(T2S_TAG_SPLIT, ''), st)) return html
  const parts = html.split(T2S_TAG_SPLIT)
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i]) parts[i] = st.conv(parts[i])
  }
  return parts.join('')
}

// ---------- 简体→繁体(反向转换, 供前台阅读"繁体"语言切换用) ----------
// 与 t2s 共享同一 OpenCC 实例(convBack: cn→t 已在 ensureT2S 内构建), 无需独立转换器。
// s2t 方向无"差异字触发检测"的等价物(简体文本中任何字都可能需转繁体变体), 故无条件
// 转换 —— 但 OpenCC cn→t 词典对已无繁体变体的字是恒等映射, 简体纯 ASCII/无变体段落
// 转换后逐字不变, 实测开销极低(纯 CJK 文本 ~0.3ms/KB)。
// 挂 globalThis 防 HMR 重复构建, 键名独立防 t2s 升级时误删
const globalForS2T = globalThis as unknown as { __novelS2T_v1?: ((s: string) => string) | null }

/** 惰性获取 cn→t 转换器(复用 ensureT2S 的 convBack, 不独立构建) */
function ensureS2T(): ((s: string) => string) | null {
  if (globalForS2T.__novelS2T_v1 !== undefined) return globalForS2T.__novelS2T_v1
  const st = ensureT2S()
  globalForS2T.__novelS2T_v1 = st ? st.convBack ?? null : null
  return globalForS2T.__novelS2T_v1
}

/** 简体→繁体(纯文本); 无条件转换(OpenCC 对无变体字恒等映射); 空值安全 */
export function s2tText(text: string | undefined | null): string {
  if (!text) return ''
  const conv = ensureS2T()
  if (!conv) return text
  return conv(text)
}

/** HTML 简体→繁体: 仅转换标签外文本段(与 t2sHtml 同口径, 标签/属性名不动)。
 *  供前台阅读"繁体"语言切换按章即时转换; 检测到 OpenCC 不可用时原样返回 */
export function s2tHtml(html: string | undefined | null): string {
  if (!html) return ''
  const conv = ensureS2T()
  if (!conv) return html
  const parts = html.split(T2S_TAG_SPLIT)
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i]) parts[i] = conv(parts[i])
  }
  return parts.join('')
}

// ---------- 实体单遍解码(防双重解码) ----------
/** 白名单实体一次扫描解码, 不回扫替换产物: 逐条 .replace 链会"链式再解码" —— 源文
 *  &amp;lt; 先被 &amp; 规则还原成 "&lt;", 又被后续 &lt; 规则二次还原成 <, 源站刻意
 *  展示的转义字面量被吃掉; 单遍正则一次消费后扫描指针越过已替换文本, &amp;lt;
 *  恒解码为字面量 "&lt;"(与浏览器对已解码文本的展示语义一致)。数字实体复用
 *  fromCodePointSafe(越界/孤立代理区返回空) */
const ENTITY_RE = /&(?:nbsp|amp|lt|gt|quot|apos|#x[0-9a-f]+|#[0-9]+);/gi
const ENTITY_BASIC: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function fromCodePointSafe(cp: number): string {
  if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return ''
  try {
    // 孤立代理区(0xD800-0xDFFF) String.fromCodePoint 直接抛 RangeError
    return String.fromCodePoint(cp)
  } catch {
    return ''
  }
}
/** 实体单遍解码(白名单实体; 不回扫替换产物防链式二次解码)。
 *  qq-e2 起导出: 下载TXT链(downloader.stripHtmlToText)与主清洗链共用同一解码口径,
 *  防 replace 链 "&amp;lt;"→"&lt;"→"<" 双重解码在各出口漂移 */
export function decodeEntitiesOnce(s: string): string {
  return s.replace(ENTITY_RE, (m) => {
    const key = m.slice(1, -1).toLowerCase()
    const basic = ENTITY_BASIC[key]
    if (basic !== undefined) return basic
    if (key.startsWith('#x')) return fromCodePointSafe(parseInt(key.slice(2), 16))
    return fromCodePointSafe(parseInt(key.slice(1), 10))
  })
}

/** 清洗章节正文HTML */
export function cleanContentHtml(raw: string, cfgOverride?: Partial<CleanConfig>): string {
  const cfg: CleanConfig = { ...DEFAULT_CLEAN_CONFIG, ...cfgOverride }
  if (!raw) return ''
  // 0. 繁体→简体(标签外文本段): 后续广告清洗/导航词匹配/存储统一在简体上进行
  let html = t2sHtml(raw)

  if (cfg.plainText) {
    // 纯文本模式: 剥全部标签, 保留换行
    // (实体解码走单遍 decodeEntitiesOnce —— 先剥真实标签后解码, 源站 "&lt;b&gt;" 类
    //  编码文本解码后保持字面量, 不会反向变成标签被误剥)
    // P0-2(39-A #2): 先剥 script/style/noscript 内容 + HTML 注释 —— 原 `<[^>]+>` 仅剥
    // 标签不剥内容, `<script>alert('x')</script>` 残留 `alert('x')` 作为正文; 共享 helper
    // stripInteractiveContent (parser.ts) 已在 parser.applyTransform / downloader.stripHtmlToText
    // 三处统一应用, 此处保留 plainText 模式特有的 br/p/div → \n 转换在预剥离之后
    let text = stripInteractiveContent(html)
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
    text = decodeEntitiesOnce(text)
    text = removeAdLines(text, cfg.adPatterns)
    text = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n\n')
    // 不再结尾二次 t2sText: 入口 t2sHtml 已转完 —— 转换非幂等(含「乾」的文本第二遍
    // 会把词组保护外的「乾县」继续转成「干县」), 双重转换是真实的简体损坏路径
    // 控制字符剥离(\b 退格等源站杂符; \t\n\r 不在剥离类内): 全库实扫发现 2 章孤立 \b
    // 随正文入库(dd 轮), 输出层统一剥离一次
    return applyFontMap(text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ''), cfg)
  }

  // HTML模式
  const $ = cheerio.load(`<div id="__clean_root">${html}</div>`)
  // 0. 硬移除脚本/样式类标签: 修复 —— 自定义清洗配置可能不带 removeSelectors(或遗漏),
  //    白名单剥壳时 script/style 的内部代码会以"纯文本"形式漏进正文
  $(`#__clean_root script, #__clean_root style, #__clean_root noscript, #__clean_root iframe, #__clean_root object, #__clean_root embed`).remove()
  // 1. 移除指定选择器(广告/脚本)
  for (const sel of cfg.removeSelectors) {
    try { $(`#__clean_root ${sel}`).remove() } catch { /* 无效选择器 */ }
  }
  // 1.5 移除分页/导航链接(下一页/上一页/目录等)
  //     30-A: 后缀 `.{0,4}` 截短漏 "下一页(共5页)"(5 字符后缀) → 升至 `.{0,12}` 容纳
  //     "(共N页)" / "(N/M)" / 章节后缀等; 同时补 31-A 新词: 返回书页 / 章节目录 /
  //     最新章节 / 推荐阅读
  $(`#__clean_root a`).each((_, el) => {
    const t = ($(el).text() || '').trim()
    if (t && /^(下一页|上一页|下页|上页|目录|首?页|尾?页|返回目录|返回书页|章节目录|最新章节|继续阅读|点击阅读|分页阅读?|加入书签|推荐本书?|推荐阅读|报错).{0,12}$/.test(t)) {
      $(el).remove()
    }
  })
  // 1.8 乱序段落重排: 部分站点(如 5165.org)把段落以 <div data-id="n"> 乱序输出作反采集
  //     手段 —— 直接清洗会保留乱序段落顺序。判定: 同一父容器下 ≥3 个 data-id 子元素且
  //     数值序列非单调递增时, 按 data-id 数值升序重组父容器内容(恢复原文段落顺序)。
  //     修复: 原 parent.html(重排字符串) 以"序列化→重解析"重组父容器全部内容, 同父容器
  //     内非 data-id 兄弟节点(真实正文段落间夹带的 span/em/br/文本等)被整体丢弃。改为
  //     DOM 节点移动: 按 data-id 升序把各 data-id 节点 appendChild 到父容器尾部, 其后
  //     紧邻的非 data-id 兄弟(直到下一个 data-id 节点为止)作为同组尾随节点一起移动;
  //     首个 data-id 之前的节点无处可随, 原地保留。单调 data-id 快路径与"无 data-id
  //     不走此路径"的判定不变, 唯一行为差异是不再吞掉这些夹带节点。
  //     重组后复刻旧版包 <p> 语义: 内部 html 以 <p>/<br> 开头时原位展开原子节点,
  //     否则子节点整体移入新建 <p>(包裹判定与旧版逐字符一致, 但不再字符串重组,
  //     属性/实体保真)。append/replaceWith 对已存在节点均为移动而非复制(cheerio 实测)。
  {
    const dEls = $(`#__clean_root [data-id]`).toArray()
    if (dEls.length >= 3) {
      const parent = $(dEls[0]).parent()
      const inParent = dEls.filter((el) => $(el).parent().is(parent))
      if (inParent.length === dEls.length) {
        const items: { n: number; el: any }[] = []
        let ok = true
        for (const el of inParent) {
          const n = Number($(el).attr('data-id'))
          if (!Number.isFinite(n)) { ok = false; break }
          items.push({ n, el })
        }
        const nums = items.map((x) => x.n)
        const monotonic = nums.every((n, i) => i === 0 || n >= nums[i - 1])
        if (ok && !monotonic) {
          // items.sort 稳定(同值保持文档序, 与旧版一致); 快照遍历期间节点仅被移动
          // 不被复制, 引用恒有效
          items.sort((a, b) => a.n - b.n)
          const tails = new Map<any, any[]>()
          let cur: any[] | null = null
          for (const node of parent.contents().toArray()) {
            const a = (node as any).attribs
            const isDataId = (node as any).type === 'tag' && !!a && Object.prototype.hasOwnProperty.call(a, 'data-id')
            if (isDataId) { cur = []; tails.set(node, cur) } else if (cur) cur.push(node)
          }
          for (const { el } of items) {
            const tail = tails.get(el)
            if (!tail) continue // 防御: 与快照不一致时跳过该项(不应发生)
            parent.append(el)
            for (const t of tail) parent.append(t)
          }
          for (const { el } of items) {
            const $el = $(el)
            const h = ($el.html() || '').trim()
            if (/^<(p|br)\b/i.test(h)) {
              $el.replaceWith($el.contents())
            } else {
              const p = $('<p></p>')
              const kids = $el.contents()
              $el.replaceWith(p)
              p.append(kids)
            }
          }
        }
      }
    }
  }
  // 2. 白名单外的标签剥壳保文本
  // 修复: 原实现 replaceWith($(el).html()) 会把子节点重新 parse 成新副本, 而迭代快照
  // 仍指向已脱离文档的旧节点 —— 外层容器(div等)先被剥壳后, 内层 span/style 等永远
  // 逃过白名单过滤泄漏进正文。改用 contents() 移动【原节点】而非字符串重解析, 快照引用
  // 保持挂载, 内层标签能继续被后续迭代处理。
  $(`#__clean_root *`).each((_, el) => {
    const tag = (el as any).tagName?.toLowerCase()
    if (tag && !cfg.whitelist.includes(tag)) {
      $(el).replaceWith($(el).contents())
    }
  })
  // 2.5 白名单标签属性消毒: 采集正文内嵌 on* 事件属性 / style 表达式会随内容入库,
  // 前台 dangerouslySetInnerHTML 渲染成活动节点(存储型注入面)。白名单语义
  // 是"只保留内容标签", 默认白名单(p/br/b/strong/em/i/u/h1-6)内所有标签均无合法属性
  // 用例 —— 属性一律剥除; 仅 a 标签(自定义白名单可能放行)保留 href 且必须为 http(s)
  // 绝对地址(与 parser.absolutize 的协议过滤同口径)。须置于 1.8 重排之后:
  // 重排依赖 data-id 属性判定, 先剥会永久禁用重排。
  $(`#__clean_root *`).each((_, el) => {
    const a = (el as any).attribs as Record<string, string> | undefined
    if (!a) return
    const tag = (el as any).tagName?.toLowerCase()
    for (const name of Object.keys(a)) {
      const keep = tag === 'a' && name === 'href' && /^https?:\/\//i.test(a[name] || '')
      if (!keep) $(el).removeAttr(name)
    }
  })
  let out = $(`#__clean_root`).html() || ''
  // 3. 广告正则清洗
  out = removeAdLines(out, cfg.adPatterns)
  // 4. 规范化 — 所有 <br> 统一转段落分隔(blqiuge/tianyabooks 等源站用 <br> 分段)
  if (cfg.normalize) {
    // 先补全 <p> 包裹: 若内容无 <p> 但有 <br>, 整体包 <p>…</p>
    if (/<br\s*\/?\s*>/i.test(out) && !/<p\b/i.test(out)) {
      out = '<p>' + out + '</p>'
    }
    // 所有 <br>(单/双)统一转 </p><p>(段落分隔)
    out = out
      .replace(/<\s*br\s*\/?\s*>/gi, '</p><p>')
      // 空段落清理(连续 </p><p></p><p> 等)
      .replace(/<p>(?:\s|&nbsp;|<\/p>|<p>)*<\/p>/gi, '')
      .replace(/<p>\s+/g, '<p>')
      .replace(/\s+<\/p>/g, '</p>')
      // 修复: 开头/结尾的空 </p>/<p> 残片
      .replace(/^<\/p>/i, '')
      .replace(/<p>$/i, '')
  }
  // 5. 若无任何p标签, 按换行重建段落
  if (!/<(p|br)\b/i.test(out)) {
    out = out
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => `<p>${l}</p>`)
      .join('')
  }
  // 6. 规范化后再跑一遍残片清理: 步骤 4/5 把 <br>/换行转成 <p> 后,
  //    原先裸露的 URL/标点残片此时才成 <p>…</p> 形式, removeAdLines 那一遍
  //    (规范化前)匹配不到 —— 出口补扫兜底(实测 blqiuge <br> 源 224 章全漏)
  out = cleanResidualFragments(out)
  // 同上: HTML 模式出口同样剥离控制字符(源站 \b 杂符曾随 <p>\b话虽… 入库)
  return applyFontMap(out.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim(), cfg)
}

// 广告正则清洗的 URL 保护例外(y-a重放): 默认首条广告正则
// (www\.)?[a-z0-9-]+\.(com|net|…)(\/\S*)? 会把正文里【带 scheme 的合法 URL 文本】
// 一并啃掉 —— "访问https://example.com/book看正文"被剥成"访问https://看正文",
// <a href="https://…"> 的 href 属性同理受损。方案(取最小): 跑广告正则前先把
// "https?://…" 完整 URL 区段掩码成 \u0000N\u0000 占位符, 正则跑完原样还原。
// 覆盖面: 正文行内 URL / <a href> 属性值 / 引号或括号上下文中的完整 URL;
// 裸域名灌水(www.xxx.com 无 scheme, 广告常态)不受保护, 照常剥除。
// 占位符损坏容忍: 若某条广告正则恰好吃掉占位符一半(如含 \d 的模式), 还原失败
// 的残留 \u0000 序列由末尾 scrub 兜底清掉, 不留控制字符进库

// bb: 广告正则编译缓存 —— removeAdLines 每章每模式 new RegExp(p, 'gi') 重新编译,
// 800 章 × 6 默认模式 = 4800 次正则编译(每次 ~0.1-0.3ms 解析+编译), 累计 0.5-1.5s/本
// 纯 CPU 开销。模块级 Map 缓存: 首次编译后复用, 模式字符串相同时直接取回 RegExp 实例。
// gi 标志的 RegExp 实例在 String.prototype.replace 全局匹配后 lastIndex 自动归零
// (ECMAScript 规范: replace 用全局正则时进入前 lastIndex 强制 0, 退出时同步 0),
// 跨调用复用安全。缓存容量: 模式来自规则配置(Rule.clean.adPatterns), 单库 Rule 数量
// 上限 ~100, 每条 6-30 个模式, 上限 ~3000 模式, Map 内存占用可忽略(<100KB); 不做 LRU
const adRegexCache = new Map<string, RegExp | null>()

/** bb: 获取或编译广告正则(缓存复用)。
 *  返回 RegExp(模式有效且非 ReDoS 嫌疑) / null(空/超长/嵌套量词/编译失败, 调用方跳过该模式)。
 *  与原 removeAdLines 内联的 ReDoS 闸门(长度 ≤300 + 嵌套量词检测)同口径, 仅缓存层叠加 */
function getAdRegex(pattern: string): RegExp | null {
  const cached = adRegexCache.get(pattern)
  if (cached !== undefined) return cached
  let re: RegExp | null = null
  // 与原内联闸门同口径: 空模式 / 超长模式(>300) / 嵌套量词嫌疑 → null(跳过)
  if (pattern && pattern.length <= 300 && !/[+*]\s*\)\s*[+*{]/.test(pattern)) {
    try { re = new RegExp(pattern, 'gi') } catch { re = null }
  }
  adRegexCache.set(pattern, re)
  return re
}

function removeAdLines(text: string, patterns: string[]): string {
  const urls: string[] = []
  let out = text.replace(/https?:\/\/[^\s"'<>]+/gi, (m) => {
    urls.push(m)
    return `\u0000${urls.length - 1}\u0000`
  })
  for (const p of patterns) {
    if (!p) continue
    // bb: 复用缓存的编译后 RegExp(首次编译, 后续章直接取回); null = 空/超长/嵌套量词/无效 → 跳过
    const re = getAdRegex(p)
    if (re) {
      try { out = out.replace(re, '') } catch { /* 替换执行异常忽略, 与原 catch 同语义 */ }
    }
  }
  // 还原被保护的 URL(良构占位符), 再清掉还原失败的控制字符残留
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => urls[Number(i)] ?? '')
  // URL 保护后的二次清理: URL 还原后, 若 URL 本身含广告域名(如 blqiuge.cc/book/xxx.html),
  // 上面被保护期间广告正则无法匹配 → 此处按 patterns 再扫一遍还原后的全文, 清掉残留 URL 广告。
  // 仅对含域名的 patterns 生效(含 "." 的模式), 避免纯文本 patterns 误伤正文。
  for (const p of patterns) {
    if (!p || !/\./.test(p)) continue // 仅含域名的模式(带.)才二次扫描 URL
    const re = getAdRegex(p)
    if (re) {
      try { out = out.replace(re, '') } catch { /* */ }
    }
  }
  // 尾部残片清理: 广告正则吃掉域名后可能残留 "https:///book/123/456.html" / "：。" / "m." 等碎片
  // → 清掉只含 URL 残片/标点/单个字母的空段落
  out = cleanResidualFragments(out)
  out = out.replace(/\u0000\d*/g, '')
  return out
}

/** 残片清理: 清掉只含 URL 残片/标点/单个字母的空 <p> 段落
 *  广告正则吃掉域名后常残留 "https:///book/123/456.html" / "：。：m." 等碎片。
 *  独立函数: removeAdLines(规范化前) 与 cleanContentHtml 出口(规范化后) 各跑一遍 ——
 *  源站用 <br>/换行分段时, 规范化前残片尚未包 <p>, 单遍清理漏网; 规范化包 <p> 后
 *  出口再扫一遍兜底(实测 blqiuge <br> 源 224 章全漏, 双遍后清零) */
function cleanResidualFragments(html: string): string {
  return html.replace(/<p[^>]*>\s*(?:https?:\/\/?|www\.[\w-]+(?:\.[\w-]+)+(?:\/\S*)?|\/[\w\/]+\.(?:html?|php|asp|jsp)|\/book\/\d+\/\d+\.html|\/\d+\.html|[：。、,.！!？?；;：\s]|m\.|手机)*\s*<\/p>/gi, '')
}

/** 清洗纯文本字段(书名/作者/分类/章节标题/简介等)。
 *  adPatterns(可选): 传入规则的 clean.adPatterns 时对文本跑广告正则清洗 ——
 *  与 cleanContentHtml 同口径的 removeAdLines(含 URL 保护), 使规则清洗范围覆盖
 *  所有采集获取到的文本字段, 不止章节正文。未传时仅做剥壳/实体解码/控制字符剥离/
 *  繁转简/空白规整(旧行为, 向后兼容) */
export function cleanTextField(
  raw: string | undefined | null,
  maxLength?: number,
  adPatterns?: string[],
): string {
  if (!raw) return ''
  let v = String(raw).replace(/<[^>]+>/g, '')
  // 实体单遍解码(含 nbsp/apos/数字实体): 旧 replace 链 &amp; 规则最前, "&amp;lt;"
  // 类序列会被后续 &lt; 规则链式二次解码; 解码置于空白规整之前, &nbsp; 与普通空格同待遇
  v = decodeEntitiesOnce(v)
  // 控制字符剥离(qq-e): dd 轮只修了正文出口(cleanContentHtml), 纯文本字段(章节标题/简介/
  // 关键词)漏网 —— 源站标题混入 \x00/\x08/\x0B 等随 DB 入库并进 JSON API/前台。
  // \t\n\r(\x09\x0A\x0D)不在剥离类内, 与正文出口同口径
  v = v.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
  // 繁体→简体(检测未命中原样返回)
  v = t2sText(v)
  // 广告正则清洗(规则 clean.adPatterns 传入时启用) —— 紧跟 t2s 之后, 使后续空白规整
  // 能抹平正则替换留下的多余空隙; removeAdLines 内部对 https?:// URL 做占位保护,
  // 短文本字段(书名/作者)无 URL 时为无操作零开销
  if (adPatterns && adPatterns.length) {
    v = removeAdLines(v, adPatterns)
  }
  v = v
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (maxLength && v.length > maxLength) {
    // 按码点截断(UTF-16 slice 会把 emoji 等 astral 字符代理对斩半产出乱码 U+FFFD)
    v = Array.from(v).slice(0, maxLength).join('')
  }
  return v
}

/** 清洗多行简介。
 *  adPatterns(可选): 传入规则的 clean.adPatterns 时替代默认广告正则 —— 使规则清洗范围
 *  覆盖简介字段(与 cleanContentHtml / cleanTextField 同口径)。未传时回退默认正则(旧行为) */
export function cleanIntro(
  raw: string | undefined | null,
  maxLength = 2000,
  adPatterns?: string[],
): string {
  if (!raw) return ''
  let v = String(raw).replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/(p|div)>/gi, '\n')
  v = v.replace(/<[^>]+>/g, '')
  v = decodeEntitiesOnce(v)
  // 控制字符剥离(qq-e): 与 cleanTextField 同口径(\t\n\r 保留, 供下方按行切段)
  v = v.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
  v = t2sText(v)
  v = removeAdLines(v, adPatterns && adPatterns.length ? adPatterns : DEFAULT_CLEAN_CONFIG.adPatterns)
  v = v
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
  if (v.length > maxLength) v = Array.from(v).slice(0, maxLength).join('')
  return v
}

/** 清洗章节标题(去书名号残留/网站后缀)。
 *  adPatterns(可选): 传入规则的 clean.adPatterns 时透传给 cleanTextField, 使规则广告
 *  正则清洗覆盖章节标题字段(与正文/书名/简介同口径)。未传时仅做默认剥壳/实体解码/
 *  繁转简(旧行为) */
export function cleanChapterTitle(
  raw: string | undefined | null,
  bookName?: string,
  adPatterns?: string[],
): string {
  if (!raw) return ''
  let t = cleanTextField(raw, undefined, adPatterns)
  if (bookName) {
    t = t.replace(new RegExp(`^${escapeReg(bookName)}\\s*`, 'g'), '')
  }
  // 修复(qq-e): 剥离切割点从「分隔符起点」改为「垃圾关键词起点」—— 原实现
  // t.slice(0, junk.index) 以匹配起点(分隔符)切割, 标题内嵌连字符且站点尾巴与正文隔了
  // 空格时把真实内容一并切掉("龙争-虎斗 www.y.com"→"龙争", 丢了"-虎斗")。
  // 关键词起点切割后: 尾巴紧贴分隔符("转折_www.x.com首发")结果不变("转折"),
  // 隔空格形态只剥尾巴本身("龙争-虎斗 www.y.com"→"龙争-虎斗");
  // 切割后残留的分隔符/空白尾巴统一清掉。无分隔符前缀的纯垃圾(如"www.x.com"整标题)
  // 仍不命中(防"我的首发日"这类正文词误伤, 与旧行为一致), 落码点截断兜底。
  // 修复(qq-e2): 量词必须懒惰(*?) —— 贪婪版回溯语义是「取最右关键词」:
  // "转折_www.x.com首发"贪婪命中最右侧"首发", 切割结果"转折_www.x.com"(域名残留!),
  // "龙争-虎斗 www.y.com"命中"y.com"残留"www."(修前双例实测皆反, 与本注释承诺相悖);
  // 懒惰版从最短前缀起试, 恒取【最左】关键词, 一切从首个垃圾词起全剥, 上述双例
  // 实测复原为"转折"/"龙争-虎斗"。
  const junk = t.match(/[_\-–—|]\s*[^_\-–—|]*?((?:www\.|[a-z0-9-]+\.(?:com|net|cc|org|info|top|xyz|vip)|中文网|文学网|小说网|首发|无弹窗|全文阅读|在线阅读|最新章节|手打|txt下载|敬请期待))/i)
  if (junk && junk.index !== undefined && junk[1]) {
    const cutAt = junk.index + junk[0].length - junk[1].length
    const cut = t.slice(0, cutAt).replace(/[\s_\-–—|]+$/, '').trim()
    if (cut) t = cut // 剥后为空则保留原标题, 避免标题被清空
  }
  // 按码点截断(与 cleanTextField/cleanIntro 同款): UTF-16 slice(0,120) 会把 emoji 等
  // astral 字符代理对斩半产出乱码(U+FFFD)
  return Array.from(t.trim()).slice(0, 120).join('') || '未命名章节'
}

function escapeReg(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
