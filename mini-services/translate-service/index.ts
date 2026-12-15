// ============================================================
// 本地翻译服务 (translate-service) — port 3016 · 三引擎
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
// 引擎 3 libre — LibreTranslate(本地自托管, pip 安装, Argos-MT/CTranslate2)
//   独立 Python 进程(127.0.0.1:5000), 本服务负责按需 spawn/预热/卸载;
//   质量≈opus 档(句级 NMT), 速度中; 支持语对取决于已装 Argos 模型(--load-only zh,en)。
//   请求经本服务代理到 LT 的 /translate(q 支持数组, 段落一批多路翻译)。
//
// 引擎路由: 请求可带 engine 字段覆盖; 缺省用 defaultEngine(启动时探测:
//   env TRANSLATE_ENGINE > 本地存在 GGUF 模型则 hymt > opus)。
//   POST /engine 可在运行时切换 defaultEngine(切换即卸载另一引擎缓存防内存叠加)。
//   POST /engine/unload 只卸载指定引擎不改默认引擎(三引擎对比编排用:
//   4GB 内存机最多常驻一个重引擎, 对比任务在引擎阶段间调它腾内存)。
//
// API:
//   GET  /health         → { ok, service, defaultEngine, libre:{installed,running,ready,booting}, langs }
//   POST /engine         → { engine: 'opus'|'hymt'|'libre' } 切换默认引擎
//   POST /engine/unload  → { engine } 仅卸载指定引擎(不动默认引擎)
//   POST /translate      → { text, from, to, engine? } → { translated, engine, ms }
//                          长文本自动分块(引擎各自上限), 结果按序拼接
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
// 推理跑在独立 Worker(opus-worker.ts), 模型缓存目录/镜像在 worker 内同名 env 读取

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

type Engine = 'opus' | 'hymt' | 'libre'
const ENGINES: Engine[] = ['opus', 'hymt', 'libre']
const modelFileExists = existsSync(HYMT_MODEL_PATH)
let defaultEngine: Engine =
  (process.env.TRANSLATE_ENGINE as Engine) || (modelFileExists ? 'hymt' : 'opus')
if (!ENGINES.includes(defaultEngine)) defaultEngine = modelFileExists ? 'hymt' : 'opus'

// ============================================================
// libre 引擎配置(本地 LibreTranslate 进程)
// ============================================================
const LT_BIN = process.env.LT_BIN || 'libretranslate'
const LT_PORT = Number(process.env.LT_PORT) || 5000
const LT_URL = `http://127.0.0.1:${LT_PORT}`
const LT_LOAD_ONLY = process.env.LT_LOAD_ONLY || 'zh,en'
/** Argos 包索引镜像(默认 raw.githubusercontent.com 在本环境被重置, 走 jsdelivr 镜像;
 *  模型文件本体在 argos-net.com, 直连可达)。须以 / 结尾(代码拼 index.json) */
const LT_ARGOS_INDEX = process.env.LT_ARGOS_INDEX || 'https://cdn.jsdelivr.net/gh/argosopentech/argospm-index@main/'
/** 首次启动(含 Argos 模型下载)等待上限; 模型已在本盘时数秒内就绪 */
const LT_BOOT_TIMEOUT_MS = Number(process.env.LT_BOOT_TIMEOUT_MS) || 15 * 60_000
const libreInstalled = !!Bun.which(LT_BIN)

// ============================================================
// opus 引擎实现(transformers.js 跑在独立 Worker 线程, 主线程保持响应)
// 语对→模型映射 MODEL_MAP 见顶部配置区
// ============================================================

let opusWorker: Worker | null = null
let opusSeq = 0
const opusPending = new Map<number, { resolve: (v: string[]) => void; reject: (e: Error) => void }>()

/** 惰性启动推理 Worker; onmessage 按 id 分发结果 */
function ensureOpusWorker(): Worker {
  if (opusWorker) return opusWorker
  opusWorker = new Worker(new URL('./opus-worker.ts', import.meta.url), { type: 'module' })
  opusWorker.onmessage = (e: MessageEvent) => {
    const { id, ok, out, error } = e.data || {}
    const pending = opusPending.get(id)
    if (!pending) return
    opusPending.delete(id)
    if (ok) pending.resolve(out as string[])
    else pending.reject(new Error(error || 'opus worker error'))
  }
  opusWorker.onerror = (e) => {
    // worker 崩溃: 拒绝全部在途请求并重置(下次翻译重新拉起)
    const err = new Error(`opus worker crashed: ${e?.message || 'unknown'}`)
    for (const [, p] of opusPending) p.reject(err)
    opusPending.clear()
    opusWorker = null
    console.error('[translate-service] [opus] worker 崩溃:', e?.message || e)
  }
  return opusWorker
}

/** 提交一批文本块到 worker 顺序翻译(单请求串行, 防模型并发互踩) */
function opusTranslateChunks(chunks: string[], from: string, to: string): Promise<string[]> {
  const pair = `${from}-${to}`
  if (!MODEL_MAP[pair]) {
    return Promise.reject(new Error(`Unsupported language pair: ${pair}. Supported: ${Object.keys(MODEL_MAP).join(', ')}`))
  }
  const w = ensureOpusWorker()
  const id = ++opusSeq
  return new Promise((resolve, reject) => {
    opusPending.set(id, { resolve, reject })
    w.postMessage({ id, chunks, pair })
  })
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
  // 与 hymt/libre 同构的段落处理: HTML 正文按段落剥标签 → 逐段翻译 → 重组 <p>。
  // 旧实现直接对整段 HTML 句子切分, 标签被当文本送进模型 → 输出碎片乱码(对比实验发现)。
  const { paras, isHtml } = htmlToParagraphs(text)

  // 展平分块(记录每段块数), 一次性交给 worker 顺序推理(主线程全程不阻塞)
  const jobs: string[] = []
  const paraCounts: number[] = []
  for (const para of paras) {
    const chunks = chunkOpus(para)
    paraCounts.push(chunks.length)
    jobs.push(...chunks)
  }
  const translated = await opusTranslateChunks(jobs, from, to)

  // 译文按段折叠回填
  const byPara: string[] = []
  let cursor = 0
  for (const n of paraCounts) {
    byPara.push(translated.slice(cursor, cursor + n).join(' ').trim())
    cursor += n
  }
  if (isHtml) return byPara.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
  return byPara.join('\n\n')
}

// ============================================================
// libre 引擎实现(本地 LibreTranslate 进程托管)
// ============================================================
interface LibreState {
  proc: Bun.Subprocess | null
  /** 启动+预热流程去重 */
  starting?: Promise<void>
  ready: boolean
  booting: boolean
  lastError: string
}
const libre: LibreState = { proc: null, ready: false, booting: false, lastError: '' }

/** LT /languages 就绪探测(包含 zh-Hans+en 才算可用; LT 的中文码为 zh-Hans 非 zh) */
async function libreProbeReady(timeoutMs = 3000): Promise<boolean> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const res = await fetch(`${LT_URL}/languages`, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!res.ok) return false
    const langs = (await res.json()) as Array<{ code: string }>
    const codes = new Set(langs.map((l) => l.code))
    return (codes.has('zh-Hans') || codes.has('zh')) && codes.has('en')
  } catch {
    return false
  }
}

/** 通用语言码 → LibreTranslate 语言码(zh → zh-Hans; LT 不接受裸 zh) */
function ltLangCode(code: string): string {
  return code === 'zh' ? 'zh-Hans' : code
}

/** 按端口清理残留监听进程(上次 OOM/崩溃留下的 LT 孤儿; 本服务是 5000 端口的所有者) */
function killPortListener(port: number): void {
  try {
    const proc = Bun.spawnSync(['ss', '-tlnp', `sport = :${port}`])
    const out = proc.stdout.toString() + proc.stderr.toString()
    const pids = new Set<string>()
    for (const m of out.matchAll(/pid=(\d+)/g)) pids.add(m[1])
    for (const pid of pids) {
      try {
        process.kill(Number(pid), 'SIGTERM')
        console.log(`[translate-service] [libre] 已清理端口 ${port} 残留进程 pid=${pid}`)
      } catch { /* 已退出 */ }
    }
  } catch { /* ss 不可用则跳过 */ }
}

/** 启动 LibreTranslate 进程并等待就绪(首次启动含模型下载, 上限 LT_BOOT_TIMEOUT_MS);
 *  就绪后预热 zh→en 语对(触发按需加载), 后续翻译才是真实耗时 */
async function ensureLibre(): Promise<void> {
  if (libre.ready && libre.proc) return
  if (libre.starting) return libre.starting
  if (!libreInstalled) throw new Error(`LibreTranslate 未安装(找不到可执行文件 ${LT_BIN}; 请先 pip install libretranslate)`)

  libre.booting = true
  libre.lastError = ''
  libre.starting = (async () => {
    // 1) 有实例在跑但并非本进程拉起(上次 OOM/崩溃的孤儿) → 清理由本进程接管, 保证生命周期可控
    if (await libreProbeReady(2000)) {
      if (!libre.proc) {
        console.log(`[translate-service] [libre] 发现端口 ${LT_PORT} 孤儿实例, 清理后重新拉起`)
        killPortListener(LT_PORT)
        // 等端口真正释放(上限 5s), 防新实例绑 port 冲突
        for (let i = 0; i < 10; i++) {
          if (!(await libreProbeReady(800))) break
          await new Promise((r) => setTimeout(r, 500))
        }
      } else {
        libre.ready = true
        libre.booting = false
        return
      }
    }
    // 内存守卫: hymt 模型(~2GB)加载中/常驻时再拉起 LT(~500MB) 会 OOM(3.9GB 机器实测被 kernel 杀)
    if (hymt.model || hymt.loading) {
      throw new Error('hymt 模型占用内存中, 请先切换到其他引擎或卸载 hymt 后再启用 LibreTranslate')
    }
    console.log(`[translate-service] [libre] 启动 LibreTranslate 进程 (port ${LT_PORT}, load-only ${LT_LOAD_ONLY})...`)
    try {
      libre.proc = Bun.spawn([LT_BIN, '--load-only', LT_LOAD_ONLY, '--host', '127.0.0.1', '--port', String(LT_PORT)], {
        stdin: 'ignore',
        stdout: 'inherit',
        stderr: 'inherit',
        env: {
          ...process.env,
          ARGOS_PACKAGE_INDEX: LT_ARGOS_INDEX,
        },
      })
      console.log(`[translate-service] [libre] 进程已拉起 pid=${libre.proc.pid}`)
    } catch (e: any) {
      console.error(`[translate-service] [libre] spawn 失败: ${e?.message || e}`)
      throw e
    }
    // 进程退出回调: 标记未就绪
    void libre.proc.exited.then((code) => {
      console.log(`[translate-service] [libre] 进程退出(code=${code})`)
      libre.proc = null
      libre.ready = false
      libre.booting = false
    })

    // 2) 轮询就绪(模型已在本盘时数秒; 首次需下载模型, 放宽到 15min)
    const t0 = Date.now()
    for (;;) {
      if (await libreProbeReady(3000)) break
      if (Date.now() - t0 > LT_BOOT_TIMEOUT_MS) {
        throw new Error(`LibreTranslate 启动超时(${Math.round(LT_BOOT_TIMEOUT_MS / 60000)}min), 检查模型下载网络`)
      }
      await new Promise((r) => setTimeout(r, 2000))
    }

    // 3) 预热 zh→en(触发服务端按需加载模型, 避免/translate 首请求被算入耗时)
    try {
      await libreCall(['你好'], 'zh', 'en', 120_000)
    } catch (e: any) {
      console.warn(`[translate-service] [libre] 预热失败(不影响服务): ${e?.message || e}`)
    }
    libre.ready = true
    libre.booting = false
    console.log(`[translate-service] [libre] 就绪(${((Date.now() - t0) / 1000).toFixed(1)}s)`)
  })()
  try {
    await libre.starting
  } catch (e: any) {
    libre.lastError = e?.message || String(e)
    libre.booting = false
    throw e
  } finally {
    libre.starting = undefined
  }
}

/** 调 LT /translate; q 支持数组(段落一批多路), 返回与输入等长的译文数组 */
async function libreCall(q: string[], source: string, target: string, timeoutMs = 120_000): Promise<string[]> {
  if (!q.length) return []
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${LT_URL}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, source: ltLangCode(source), target: ltLangCode(target), format: 'text' }),
      signal: ctrl.signal,
    })
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`LibreTranslate HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }
    const json = (await res.json()) as { translatedText?: string | string[] }
    const out = json.translatedText
    if (typeof out === 'string') return [out]
    if (Array.isArray(out) && out.length === q.length) return out
    throw new Error('LibreTranslate 响应格式异常')
  } finally {
    clearTimeout(timer)
  }
}

/** libre 翻译入口: 与 hymt 同构(HTML 按段落→批量翻译→重组 <p>; 纯文本按空行分段) */
async function translateLibre(text: string, from: string, to: string): Promise<string> {
  await ensureLibre()
  const { paras, isHtml } = htmlToParagraphs(text)

  // 段落级分块(LT 底层 argos/opus-mt 单段超长会截断, 2000 字符保守分块)
  const jobs: string[] = []
  for (const para of paras) {
    for (const c of chunkOpus(para, 2000)) jobs.push(c)
  }
  const translated = await libreCall(jobs, from, to)

  // 译文按段回填(jobs 段序与 paras 段序一致: 每段块数可变, 按序折叠)
  const byPara: string[] = []
  let cursor = 0
  for (const para of paras) {
    const n = chunkOpus(para, 2000).length
    byPara.push(translated.slice(cursor, cursor + n).join(' '))
    cursor += n
  }

  if (isHtml) return byPara.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
  return byPara.join('\n\n')
}

/** 卸载 libre: 杀进程释放 Python/CTranslate2 内存 */
async function unloadLibre(): Promise<void> {
  if (libre.starting) {
    try { await libre.starting } catch { /* 启动失败也算完成 */ }
  }
  if (libre.proc) {
    try { libre.proc.kill() } catch { /* 已退出 */ }
    try { await libre.proc.exited } catch { /* 同上 */ }
    libre.proc = null
  }
  libre.ready = false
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

/** opus worker 不做 terminate。
 *  Bun 1.3.14 实测: worker.terminate() 只要 worker 加载过 onnxruntime(NAPI) 模型,
 *  无论空闲与否都会原生崩溃(napi_create_reference / napi_create_error panic)。
 *  opus 模型仅 ~300MB, 常驻换稳定+免重载, 卸载语义降级为纯日志。 */
async function unloadEngine(engine: Engine): Promise<void> {
  if (engine === 'opus') {
    console.log('[translate-service] [opus] worker 常驻保留(Bun terminate 崩溃规避), 内存占用 ~300MB')
  } else if (engine === 'hymt') {
    // 关键: 若模型正在加载中(async), 必须等加载完成再 dispose —
    // 否则 loadHymt 完成后模型照常驻留内存, 与新引擎叠加 → 4GB 机器 OOM(实测)
    if (hymt.loading) {
      try { await hymt.loading } catch { /* 加载失败也无需 dispose */ }
    }
    if (hymt.model) {
      await hymtQueue.catch(() => {})
      try { await hymt.model.dispose() } catch { /* dispose 返回类型不定, 兜底 */ }
      hymt.model = null
      console.log('[translate-service] [hymt] 模型已卸载(下次翻译重新加载)')
    }
    hymt.loading = undefined
  } else if (engine === 'libre') {
    await unloadLibre()
    console.log('[translate-service] [libre] 进程已卸载')
  }
}

/** 仅卸载指定引擎(不改 defaultEngine; 三引擎对比编排用: 引擎阶段间腾内存) */
async function unloadEngineOnly(engine: Engine): Promise<void> {
  await unloadEngine(engine)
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
        opusWorkerAlive: !!opusWorker,
        libre: {
          installed: libreInstalled,
          running: !!libre.proc,
          ready: libre.ready,
          booting: libre.booting,
          error: libre.lastError,
          url: LT_URL,
        },
        langs: Object.keys(MODEL_MAP).concat(modelFileExists ? ['hymt-33langs'] : []).concat(libreInstalled ? ['libre-zh-en'] : []),
      }, { headers: corsHeaders })
    }

    // 仅卸载指定引擎(不动默认引擎; 三引擎对比编排用)
    if (url.pathname === '/engine/unload' && req.method === 'POST') {
      let body: any
      try {
        body = await req.json()
      } catch {
        return Response.json({ error: 'invalid JSON body' }, { status: 400, headers: corsHeaders })
      }
      const engine = body?.engine
      if (!ENGINES.includes(engine)) {
        return Response.json({ error: 'engine must be "opus", "hymt" or "libre"' }, { status: 400, headers: corsHeaders })
      }
      await unloadEngineOnly(engine)
      return Response.json({ ok: true, unloaded: engine, defaultEngine }, { headers: corsHeaders })
    }

    // 运行时切换默认引擎(切换即卸载另一引擎, 防 4GB 内存机双模型叠加 OOM)
    if (url.pathname === '/engine' && req.method === 'POST') {
      console.log(`[translate-service] /engine POST ua=${(req.headers.get('user-agent') || '-').slice(0, 60)}`)
      let body: any
      try {
        body = await req.json()
      } catch {
        return Response.json({ error: 'invalid JSON body' }, { status: 400, headers: corsHeaders })
      }
      const engine = body?.engine
      if (!ENGINES.includes(engine)) {
        return Response.json({ error: 'engine must be "opus", "hymt" or "libre"' }, { status: 400, headers: corsHeaders })
      }
      if (engine === 'hymt' && !modelFileExists) {
        return Response.json({ error: `hymt 模型文件不存在: ${HYMT_MODEL_PATH}` }, { status: 409, headers: corsHeaders })
      }
      if (engine === 'libre' && !libreInstalled) {
        return Response.json({ error: `LibreTranslate 未安装(找不到 ${LT_BIN}); 请先 pip install libretranslate` }, { status: 409, headers: corsHeaders })
      }
      const prev = defaultEngine
      defaultEngine = engine
      if (prev !== engine) {
        await unloadEngine(prev)
        // 切到 libre: 后台拉起进程+预热(首次含模型下载可能数分钟, 不阻塞响应);
        // 就绪状态看 /health 的 libre.ready/booting
        if (engine === 'libre') void ensureLibre().catch((e) => console.error(`[translate-service] [libre] 后台启动失败: ${e?.message || e}`))
      }
      console.log(`[translate-service] 默认引擎切换: ${prev} → ${engine}`)
      return Response.json({ ok: true, defaultEngine, previous: prev, libreBooting: engine === 'libre' && libre.booting }, { headers: corsHeaders })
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
      const engine: Engine = ENGINES.includes(body?.engine) ? body.engine : defaultEngine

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
        } else if (engine === 'libre') {
          if (!libreInstalled) {
            return Response.json({ error: `LibreTranslate 未安装(找不到 ${LT_BIN})` }, { status: 503, headers: corsHeaders })
          }
          translated = await translateLibre(text, fromNorm, toNorm)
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

console.log(`[translate-service] 本地翻译服务已启动 http://${HOST}:${PORT} (/health /engine /engine/unload /translate)`)
console.log(`[translate-service] 默认引擎: ${defaultEngine}${modelFileExists ? '' : ' (hymt 模型缺失)'}${libreInstalled ? '' : ' (libre 未安装)'}`)
console.log(`[translate-service] [hymt] 模型路径: ${HYMT_MODEL_PATH}${modelFileExists ? '' : ' (未找到)'}`)
console.log(`[translate-service] [opus] 语对: ${Object.keys(MODEL_MAP).join(', ')}, 推理线程: Worker 隔离`)
console.log(`[translate-service] [libre] 二进制: ${LT_BIN}${libreInstalled ? '' : ' (未安装, pip install libretranslate)'}, 目标: ${LT_URL}`)
