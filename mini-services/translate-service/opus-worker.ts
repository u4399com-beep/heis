// ============================================================
// opus 推理 Worker — 把 transformers.js 的 WASM 推理隔离到独立线程
//
// 动机(引擎对比实验发现): onnxruntime-web(WASM) 的 session.run 同步占用 JS 线程,
// 大段落推理期间整个 translate-service 事件循环被卡死(health/engine 端点全部无响应,
// 主应用 health 探测 3s 超时误报"服务离线")。
// 挪进 Worker 后: 主线程保持响应, 推理阻塞只影响 worker 自身。
//
// 协议: { id, chunks: string[], pair: 'zh-en' } → { id, ok, out?: string[], error? }
// 模型缓存目录/远端镜像与主进程同款(env 透传), 首次使用自动下载。
// ============================================================
import { pipeline, env } from '@xenova/transformers'

const OPUS_CACHE_DIR = process.env.MODEL_CACHE_DIR || './models'
const OPUS_REMOTE_HOST = process.env.HF_HOST || 'https://hf-mirror.com'

const MODEL_MAP: Record<string, string> = {
  'zh-en': 'Xenova/opus-mt-zh-en',
  'en-zh': 'Xenova/opus-mt-en-zh',
}

const cache = new Map<string, Promise<any>>()

async function getTranslator(pair: string): Promise<any> {
  const hit = cache.get(pair)
  if (hit) return hit
  const modelName = MODEL_MAP[pair]
  if (!modelName) throw new Error(`Unsupported language pair: ${pair}. Supported: ${Object.keys(MODEL_MAP).join(', ')}`)
  console.log(`[opus-worker] 加载模型 ${modelName} (${pair})...`)
  env.cacheDir = OPUS_CACHE_DIR
  env.remoteHost = OPUS_REMOTE_HOST
  const p = pipeline('translation', modelName, { quantized: true })
  cache.set(pair, p)
  try {
    await p
    console.log(`[opus-worker] 模型 ${pair} 加载完成`)
  } catch (e) {
    cache.delete(pair)
    throw e
  }
  return p
}

self.onmessage = async (e: MessageEvent) => {
  const { id, chunks, pair } = e.data || {}
  if (typeof id !== 'number' || !Array.isArray(chunks)) return
  try {
    const translator = await getTranslator(String(pair))
    const out: string[] = []
    for (const chunk of chunks) {
      if (!chunk || !chunk.trim()) {
        out.push('')
        continue
      }
      const result = await translator(chunk, { max_length: 512, truncation: true })
      const translated = Array.isArray(result)
        ? result.map((r: any) => r?.translation_text || '').join('')
        : result?.translation_text || ''
      out.push(translated)
    }
    self.postMessage({ id, ok: true, out })
  } catch (err: any) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) })
  }
}

console.log('[opus-worker] 已启动(推理隔离线程)')
