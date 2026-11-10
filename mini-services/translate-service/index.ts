// ============================================================
// 本地翻译服务 (translate-service) — port 3016
//
// 基于 @xenova/transformers (transformers.js) + OPUS-MT ONNX 模型,
// 提供 CPU 本地翻译(无需 GPU / 无需外部 API)。
//
// 语对支持(按需扩展, 首次加载自动从 HuggingFace Hub 下载缓存):
//   zh → en: Xenova/opus-mt-zh-en (~50MB, 中译英)
//   en → zh: Xenova/opus-mt-en-zh (~50MB, 英译中, 预留)
//   后续扩展 ja/ko/fr 等: 在 MODEL_MAP 增加条目即可
//
// API:
//   GET  /health    → { ok, service, langs: ["zh-en"], modelsLoaded: ["zh-en"] }
//   POST /translate → { text, from, to } → { translated, from, to, ms }
//                     长文本自动分块(每块 ≤ 2000 字符), 结果按序拼接
//
// 仅绑定 127.0.0.1, 主应用通过 fetch 调用(不经 caddy 网关)
// ============================================================
import { pipeline, env } from '@xenova/transformers'

const PORT = Number(process.env.PORT) || 3016
const HOST = '127.0.0.1'

// 模型缓存目录(与主应用 data/ 同级, Docker 内映射到 volume)
env.cacheDir = process.env.MODEL_CACHE_DIR || './models'

// 禁用远程模型校验(本地缓存模式, 避免每次启动都请求 Hub)
env.remoteModel = true
env.remoteHost = process.env.HF_HOST || 'https://hf-mirror.com' // 国内镜像加速

// ---------- 语对 → 模型名映射 ----------
const MODEL_MAP: Record<string, string> = {
  'zh-en': 'Xenova/opus-mt-zh-en',
  'en-zh': 'Xenova/opus-mt-en-zh',
}

// ---------- 模型惰性加载缓存 ----------
interface LoadedModel {
  translator: any
  loadedAt: number
}
const modelCache = new Map<string, LoadedModel>()

/** 惰性加载某语对的翻译 pipeline(首次调用时下载模型, 后续复用) */
async function getTranslator(fromLang: string, toLang: string): Promise<any> {
  const key = `${fromLang}-${toLang}`
  const cached = modelCache.get(key)
  if (cached) return cached.translator

  const modelName = MODEL_MAP[key]
  if (!modelName) {
    throw new Error(`Unsupported language pair: ${key}. Supported: ${Object.keys(MODEL_MAP).join(', ')}`)
  }

  console.log(`[translate-service] 加载模型 ${modelName} (${key})...`)
  const translator = await pipeline('translation', modelName, {
    quantized: true, // 量化模型更小更快(CPU 友好)
  })
  modelCache.set(key, { translator, loadedAt: Date.now() })
  console.log(`[translate-service] 模型 ${key} 加载完成`)
  return translator
}

// ---------- 长文本分块 ----------
const MAX_CHUNK_CHARS = 2000 // OPUS-MT 单次输入上限 ~512 token, 按字符保守切 2000

/** 将长文本按句号/换行/长度分块, 尽量在自然断点切分 */
function chunkText(text: string, maxLen = MAX_CHUNK_CHARS): string[] {
  if (text.length <= maxLen) return [text]
  const chunks: string[] = []
  // 优先在句号/问号/感叹号/换行处切分
  const sentences = text.split(/(?<=[。！？!?\.])\s*|(?<=\n)/)
  let current = ''
  for (const s of sentences) {
    if ((current + s).length > maxLen) {
      if (current) chunks.push(current)
      // 单句超长时硬切
      if (s.length > maxLen) {
        for (let i = 0; i < s.length; i += maxLen) {
          chunks.push(s.slice(i, i + maxLen))
        }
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

// ---------- HTTP 服务 ----------
const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  idleTimeout: 120, // 翻译长文本可能需要较长时间

  async fetch(req) {
    const url = new URL(req.url)

    // CORS 头(本地调用, 预检友好)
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
        langs: Object.keys(MODEL_MAP),
        modelsLoaded: Array.from(modelCache.keys()),
        cacheDir: env.cacheDir,
      }, { headers: corsHeaders })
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

      // 语对标准化: zh-CN/zh-TW → zh, en-US → en
      const fromNorm = from.split('-')[0].toLowerCase()
      const toNorm = to.split('-')[0].toLowerCase()
      const pairKey = `${fromNorm}-${toNorm}`
      if (!MODEL_MAP[pairKey]) {
        return Response.json({
          error: `unsupported language pair: ${pairKey}`,
          supported: Object.keys(MODEL_MAP),
        }, { status: 400, headers: corsHeaders })
      }

      try {
        const translator = await getTranslator(fromNorm, toNorm)
        const chunks = chunkText(text)
        const translatedChunks: string[] = []

        for (const chunk of chunks) {
          if (!chunk.trim()) {
            translatedChunks.push('')
            continue
          }
          const result = await translator(chunk, {
            max_length: 512,
            truncation: true,
          })
          // transformers.js translation pipeline 返回 [{translation_text: "..."}]
          const translated = Array.isArray(result)
            ? result.map((r: any) => r?.translation_text || '').join('')
            : result?.translation_text || ''
          translatedChunks.push(translated)
        }

        const translated = translatedChunks.join('')
        return Response.json({
          translated,
          from: fromNorm,
          to: toNorm,
          chunks: chunks.length,
          ms: Date.now() - startMs,
        }, { headers: corsHeaders })
      } catch (e: any) {
        console.error(`[translate-service] 翻译失败:`, e?.message || e)
        return Response.json({
          error: `translation failed: ${e?.message || String(e)}`,
        }, { status: 502, headers: corsHeaders })
      }
    }

    return new Response('Not found', { status: 404, headers: corsHeaders })
  },
})

console.log(`[translate-service] 本地翻译服务已启动 http://${HOST}:${PORT} (/health /translate)`)
console.log(`[translate-service] 模型缓存目录: ${env.cacheDir}`)
console.log(`[translate-service] 支持语对: ${Object.keys(MODEL_MAP).join(', ')}`)
console.log(`[translate-service] 提示: 首次翻译某语对时会自动下载模型(约50MB), 请耐心等待`)
