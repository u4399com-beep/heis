// ============================================================
// 本地翻译服务 (translate-service) — port 3016 · 双引擎
//
// 引擎 1 opus — @xenova/transformers + OPUS-MT ONNX(~50MB/语对)
//   快速(CPU ~100字/s), 质量一般; 语对映射见 MODEL_MAP, 首次使用自动下载。
//
// 引擎 2 hymt — 腾讯混元 HY-MT1.5-1.8B GGUF(node-llama-cpp / llama.cpp)
//   模型: models/hy-mt1.5-1.8b-q4_k_m.gguf(~1.1GB, hf-mirror 下载)
//   高质量(专名保留/行文流畅/33语种+方言+文言), CPU 1.8B Q4 约 5-8字/s,
//   章节级批翻耗时长 → 适合后台队列; 提示词用官方模板:
//     ZH<=>XX: 将以下文本翻译为{target}，注意只需要输出翻译后的结果，不要额外解释：
//     XX<=>XX: Translate the following segment into {target}, without additional explanation.
//   采样参数(官方推荐): temp 0.7 / top_k 20 / top_p 0.6 / repeat_penalty 1.05
//   HTML 正文按段落剥标签 → 逐段翻译 → 重组 <p>...</p>(与前台 ReadView 渲染契约一致)
//
// 引擎路由: 请求可带 engine 字段覆盖; 缺省用 defaultEngine(启动时探测:
//   env TRANSLATE_ENGINE > 本地存在 GGUF 模型则 hymt > opus)。
//   POST /engine 可在运行时切换 defaultEngine(切换即卸载另一引擎缓存防内存叠加)。
//
// API:
//   GET  /health    → { ok, service, defaultEngine, engines: {...}, langs }
//   POST /engine    → { engine: 'opus' | 'hymt' } 切换默认引擎
//   POST /translate → { text, from, to, engine? } → { translated, engine, ms }
//                     长文本自动分块(引擎各自上限), 结果按序拼接
//
// 仅绑定 127.0.0.1, 主应用通过 fetch 调用(不经 caddy 网关)
// ============================================================
import { existsSync } from 'fs'
import { resolve } from 'path'

const PORT = Number(process.env.PORT) || 3016
const HOST = '127.0.0.1'

// ---------- hymt 引擎配置 ----------
const HYMT_MODEL_PATH = process.env.HYMT_MODEL_PATH || resolve(import.meta.dir, 'models/hy-mt1.5-1.8b-q4_k_m.gguf')
const HYMT_CONTEXT_SIZE = 4096
/** 单段翻译上限(CJK 字符): 700字 ≈ ~900 token 输入 + ~1000 token 输出, 4096 窗口内从容 */
const HYMT_CHUNK_CHARS = 700

// ---------- opus 引擎配置 ----------
// 模型缓存目录(与主应用 data/ 同级, Docker 内映射到 volume)
const OPUS_CACHE_DIR = process.env.MODEL_CACHE_DIR || './models'
const OPUS_REMOTE_HOST = process.env.HF_HOST || 'https://hf-mirror.com' // 国内镜像加速

// ---------- 语对 → OPUS 模型名映射 ----------
const MODEL_MAP: Record<string, string> = {
  'zh-en': 'Xenova/opus-mt-zh-en',
  'en-zh': 'Xenova/opus-mt-en-zh',
}

// ---------- 目标语言名(提示词模板用; HY-MT1.5 支持 33 语种, 未列出的语种回退英文模板+语言码) ----------
const LANG_NAMES: Record<string, { zh: string; en: string }> = {
  en: { zh: '英语', en: 'English' },
  zh: { zh: '中文', en: 'Chinese' },
  zhTW: { zh: '繁体中文', en: 'Traditional Chinese' },
  ja: { zh: '日语', en: 'Japanese' },
  ko: { zh: '韩语', en: 'Korean' },
  fr: { zh: '法语', en: 'French' },
  de: { zh: '德语', en: 'German' },
  ru: { zh: '俄语', en: 'Russian' },
  es: { zh: '西班牙语', en: 'Spanish' },
  pt: { zh: '葡萄牙语', en: 'Portuguese' },
  it: { zh: '意大利语', en: 'Italian' },
  ar: { zh: '阿拉伯语', en: 'Arabic' },
  th: { zh: '泰语', en: 'Thai' },
  vi: { zh: '越南语', en: 'Vietnamese' },
  id: { zh: '印尼语', en: 'Indonesian' },
  ms: { zh: '马来语', en: 'Malay' },
  yue: { zh: '粤语', en: 'Cantonese' },
  wyw: { zh: '文言文', en: 'Classical Chinese' },
}

type Engine = 'opus' | 'hymt'
const modelFileExists = existsSync(HYMT_MODEL_PATH)
let defaultEngine: Engine =
  (process.env.TRANSLATE_ENGINE as Engine) || (modelFileExists ? 'hymt' : 'opus')
if (!['opus', 'hymt'].includes(defaultEngine)) defaultEngine = modelFileExists ? 'hymt' : 'opus'

// ============================================================
// opus 引擎实现(transformers.js, 惰性动态 import)
// ============================================================
interface LoadedOpus {
  translator: any
  loadedAt: number
}
const opusCache = new Map<string, LoadedOpus>()

async function getOpusTranslator(fromLang: string, toLang: string): Promise<any> {
  const key = `${fromLang}-${toLang}`
  const cached = opusCache.get(key)
  if (cached) return cached.translator

  const modelName = MODEL_MAP[key]
  if (!modelName) throw new Error(`Unsupported language pair: ${key}. Supported: ${Object.keys(MODEL_MAP).join(', ')}`)

  console.log(`[translate-service] [opus] 加载模型 ${modelName} (${key})...`)
  const { pipeline, env } = await import('@xenova/transformers')
  env.cacheDir = OPUS_CACHE_DIR
  env.remoteHost = OPUS_REMOTE_HOST
  const translator = await pipeline('translation', modelName, { quantized: true })
  opusCache.set(key, { translator, loadedAt: Date.now() })
  console.log(`[translate-service] [opus] 模型 ${key} 加载完成`)
  return translator
}

/** opus 长文本分块(OPUS-MT 单次输入 ~512 token, 2000 字符保守) */
function chunkOpus(text: string, maxLen = 2000): string[] {
  if (text.length <= maxLen) return [text]
  const chunks: string[] = []
  const sentences = text.split(/(?<=[。！？!?\.])\s*|(?<=\n)/)
  let current = ''
  for (const s of sentences) {
    if ((current + s).length > maxLen) {
      if (current) chunks.push(current)
      if (s.length > maxLen) {
        for (let i = 0; i < s.length; i += maxLen) chunks.push(s.slice(i, i + maxLen))
        current = ''
      } else {
        current = s
      }
    } else {
      current += s
    }
  }
  if (current) chunks.push(current)
  return chunks
}

async function translateOpus(text: string, from: string, to: string): Promise<string> {
  const translator = await getOpusTranslator(from, to)
  const chunks = chunkOpus(text)
  const out: string[] = []
  for (const chunk of chunks) {
    if (!chunk.trim()) {
      out.push('')
      continue
    }
    const result = await translator(chunk, { max_length: 512, truncation: true })
    const translated = Array.isArray(result)
      ? result.map((r: any) => r?.translation_text || '').join('')
      : result?.translation_text || ''
    out.push(translated)
  }
  return out.join('')
}

// ============================================================
// hymt 引擎实现(node-llama-cpp, 惰性动态 import; 请求串行队列)
// ============================================================
interface HymtState {
  llama: any
  model: any
  loading?: Promise<void>
}
const hymt: HymtState = { llama: null, model: null }

/** hymt 请求串行(CPU 单实例; 排队执行防 KV 互踩/内存翻倍) */
let hymtQueue: Promise<unknown> = Promise.resolve()

async function loadHymt(): Promise<void> {
  if (hymt.model) return
  if (hymt.loading) return hymt.loading
  hymt.loading = (async () => {
    console.log(`[translate-service] [hymt] 加载 GGUF 模型 ${HYMT_MODEL_PATH} ...`)
    const t = Date.now()
    const nlc = await import('node-llama-cpp')
    hymt.llama = await nlc.getLlama()
    hymt.model = await hymt.llama.loadModel({ modelPath: HYMT_MODEL_PATH, gpuLayers: 0 })
    console.log(`[translate-service] [hymt] 模型加载完成(${((Date.now() - t) / 1000).toFixed(1)}s)`)
  })()
  try {
    await hymt.loading
  } catch (e) {
    hymt.loading = undefined
    throw e
  }
}

/** 纯文本长文分句分块(优先句读断点, 超长句硬切) */
function chunkPlain(text: string, maxLen = HYMT_CHUNK_CHARS): string[] {
  if (text.length <= maxLen) return [text]
  const chunks: string[] = []
  const sentences = text.split(/(?<=[。！？!?\.;；])/)
  let current = ''
  for (const s of sentences) {
    if ((current + s).length > maxLen) {
      if (current) chunks.push(current)
      if (s.length > maxLen) {
        for (let i = 0; i < s.length; i += maxLen) chunks.push(s.slice(i, i + maxLen))
        current = ''
      } else {
        current = s
      }
    } else {
      current += s
    }
  }
  if (current) chunks.push(current)
  return chunks
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 从 HTML 章节正文提取段落纯文本(<p> 块优先, <br> 次之, 纯文本按空行分段) */
function htmlToParagraphs(text: string): { paras: string[]; isHtml: boolean } {
  if (/<p[\s>]/i.test(text)) {
    const blocks = text.match(/<p[\s>][\s\S]*?<\/p>/gi) || []
    const paras = blocks
      .map((b) => b.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim())
      .filter((p) => p.length > 0)
    if (paras.length > 0) return { paras, isHtml: true }
  }
  if (/<br\s*\/?>/i.test(text)) {
    const paras = text
      .split(/<br\s*\/?>/i)
      .map((p) => p.replace(/<[^>]+>/g, '').trim())
      .filter((p) => p.length > 0)
    if (paras.length > 0) return { paras, isHtml: true }
  }
  return {
    paras: text.split(/\n{2,}/).map((p) => p.replace(/<[^>]+>/g, '').trim()).filter((p) => p.length > 0),
    isHtml: false,
  }
}

/** hymt 翻译入口: HTML 正文按段落翻译后重组 <p>; 纯文本按空行分段回填 */
async function translateHymt(text: string, from: string, to: string): Promise<string> {
  await loadHymt()
  const { paras, isHtml } = htmlToParagraphs(text)

  // 串行队列: 逐段翻译(每次独立 context, KV 零残留)
  const tasks: Promise<string>[] = []
  let chain: Promise<unknown> = hymtQueue
  for (const para of paras) {
    const task = chain.then(async () => {
      const chunks = chunkPlain(para)
      const parts: string[] = []
      for (const c of chunks) {
        // 每块独立 context: 创建 → 翻译 → 释放(权重常驻, KV 不滞留)
        const ctx = await hymt.model.createContext({ contextSize: HYMT_CONTEXT_SIZE })
        parts.push(await hymtTranslateChunkOnce(ctx, c, from, to))
      }
      return parts.join(' ')
    })
    chain = task.catch(() => '')
    tasks.push(task)
  }
  hymtQueue = chain
  const translated = await Promise.all(tasks)

  if (isHtml) return translated.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
  return translated.join('\n\n')
}

/** 单 context 单块翻译(hymtTranslateChunk 的 context 已建好的变体) */
async function hymtTranslateChunkOnce(ctx: any, text: string, from: string, to: string): Promise<string> {
  try {
    const { LlamaChatSession } = await import('node-llama-cpp')
    const names = LANG_NAMES[to] || { zh: to, en: to }
    const prompt =
      from === 'zh' || to === 'zh'
        ? `将以下文本翻译为${names.zh}，注意只需要输出翻译后的结果，不要额外解释：\n\n${text}`
        : `Translate the following segment into ${names.en}, without additional explanation.\n\n${text}`
    const session = new LlamaChatSession({
      contextSequence: ctx.getSequence(),
      temperature: 0.7,
      topK: 20,
      topP: 0.6,
      repeatPenalty: 1.05,
    })
    const out = await session.prompt(prompt, { maxTokens: 2048 })
    try { session.dispose() } catch { /* void 返回, 忽略 */ }
    return out.trim()
  } finally {
    // 整个 context(含 KV cache)用完即释放, 防跨请求状态污染与内存滞留
    try { ctx.dispose() } catch { /* 同上 */ }
  }
}

/** 引擎卸载(切换时释放另一引擎内存): opus 清 pipeline 缓存; hymt 释放模型 */
async function unloadEngine(engine: Engine): Promise<void> {
  if (engine === 'opus') {
    opusCache.clear()
    console.log('[translate-service] [opus] 引擎缓存已释放')
  } else if (engine === 'hymt' && hymt.model) {
    await hymtQueue.catch(() => {})
    try { await hymt.model.dispose() } catch { /* dispose 返回类型不定, 兜底 */ }
    hymt.model = null
    hymt.loading = undefined
    console.log('[translate-service] [hymt] 模型已卸载(下次翻译重新加载)')
  }
}

// ============================================================
// HTTP 服务
// ============================================================
const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  idleTimeout: 255, // Bun 上限 255s; hymt 单段(≤700字)翻译 <4min 场景由分块保证不超时

  async fetch(req) {
    const url = new URL(req.url)
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders })
    }

    // 健康检查
    if (url.pathname === '/health') {
      return Response.json({
        ok: true,
        service: 'translate-service',
        port: PORT,
        defaultEngine,
        modelFileExists,
        hymtModelPath: HYMT_MODEL_PATH,
        hymtLoaded: !!hymt.model,
        opusPairs: Object.keys(MODEL_MAP),
        opusLoaded: Array.from(opusCache.keys()),
        langs: Object.keys(MODEL_MAP).concat(modelFileExists ? ['hymt-33langs'] : []),
      }, { headers: corsHeaders })
    }

    // 运行时切换默认引擎(切换即卸载另一引擎, 防 4GB 内存机双模型叠加 OOM)
    if (url.pathname === '/engine' && req.method === 'POST') {
      let body: any
      try {
        body = await req.json()
      } catch {
        return Response.json({ error: 'invalid JSON body' }, { status: 400, headers: corsHeaders })
      }
      const engine = body?.engine
      if (engine !== 'opus' && engine !== 'hymt') {
        return Response.json({ error: 'engine must be "opus" or "hymt"' }, { status: 400, headers: corsHeaders })
      }
      if (engine === 'hymt' && !modelFileExists) {
        return Response.json({ error: `hymt 模型文件不存在: ${HYMT_MODEL_PATH}` }, { status: 409, headers: corsHeaders })
      }
      const prev = defaultEngine
      defaultEngine = engine
      if (prev !== engine) await unloadEngine(prev === 'opus' ? 'opus' : 'hymt')
      console.log(`[translate-service] 默认引擎切换: ${prev} → ${engine}`)
      return Response.json({ ok: true, defaultEngine, previous: prev }, { headers: corsHeaders })
    }

    // 翻译
    if (url.pathname === '/translate' && req.method === 'POST') {
      const startMs = Date.now()
      let body: any
      try {
        body = await req.json()
      } catch {
        return Response.json({ error: 'invalid JSON body' }, { status: 400, headers: corsHeaders })
      }

      const { text, from, to } = body || {}
      if (typeof text !== 'string' || !text.trim()) {
        return Response.json({ error: 'missing or invalid "text"' }, { status: 400, headers: corsHeaders })
      }
      if (typeof from !== 'string' || typeof to !== 'string') {
        return Response.json({ error: 'missing "from" or "to" language code' }, { status: 400, headers: corsHeaders })
      }
      const engine: Engine = body?.engine === 'opus' || body?.engine === 'hymt' ? body.engine : defaultEngine

      // 语对标准化: zh-CN/zh-TW → zh, en-US → en
      const fromNorm = from.split('-')[0].toLowerCase()
      const toNorm = to.split('-')[0].toLowerCase()

      try {
        let translated: string
        if (engine === 'hymt') {
          if (!modelFileExists) {
            return Response.json({ error: `hymt 模型文件不存在: ${HYMT_MODEL_PATH}` }, { status: 503, headers: corsHeaders })
          }
          translated = await translateHymt(text, fromNorm, toNorm)
        } else {
          translated = await translateOpus(text, fromNorm, toNorm)
        }
        return Response.json({
          translated,
          engine,
          from: fromNorm,
          to: toNorm,
          ms: Date.now() - startMs,
        }, { headers: corsHeaders })
      } catch (e: any) {
        console.error(`[translate-service] [${engine}] 翻译失败:`, e?.message || e)
        return Response.json({
          error: `translation failed: ${e?.message || String(e)}`,
        }, { status: 502, headers: corsHeaders })
      }
    }

    return new Response('Not found', { status: 404, headers: corsHeaders })
  },
})

console.log(`[translate-service] 本地翻译服务已启动 http://${HOST}:${PORT} (/health /engine /translate)`)
console.log(`[translate-service] 默认引擎: ${defaultEngine}${modelFileExists ? '' : ' (hymt 模型缺失, 仅 opus 可用)'}`)
console.log(`[translate-service] [hymt] 模型路径: ${HYMT_MODEL_PATH}${modelFileExists ? '' : ' (未找到)'}`)
console.log(`[translate-service] [opus] 语对: ${Object.keys(MODEL_MAP).join(', ')}, 缓存目录: ${OPUS_CACHE_DIR}`)
