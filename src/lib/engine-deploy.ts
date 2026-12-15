// ============================================================
// 引擎部署编排 — 一键下载/安装翻译引擎(进程内单例部署任务)
//
// 三引擎部署动作(与 engine-presets 对应):
//   opus  → 触发 translate-service 一次预热翻译, transformers.js 自动从
//           hf-mirror 下载 ~50MB ONNX 模型(服务内已有此能力, 这里只触发)
//   hymt  → node child_process 拉起 curl 下载 GGUF(hf-mirror 直链,
//           -C - 断点续传)到 mini-services/translate-service/models/;
//           进度 = 文件大小 / 总大小(HEAD 预取), 完成后 service 热探测即用
//   libre → 拉起 scripts/deploy-libre.sh(pip 装 LibreTranslate +
//           argos zh↔en 模型预装, 走可达镜像), 日志尾随供 UI 展示
//
// 状态机: idle | running | done | error (单任务互斥, 引擎部署不可并发)
// 主应用跑在 node 运行时 → child_process.spawn(detached+unref 防阻塞)
// ============================================================
import { spawn, type ChildProcess } from 'child_process'
import { existsSync, statSync } from 'fs'
import { resolve } from 'path'
import { checkTranslateService } from './translate'
import type { PresetEngineId } from './engine-presets'

export interface DeployJob {
  engine: PresetEngineId
  status: 'running' | 'done' | 'error'
  /** 0~100(下载类任务有量化的进度; 安装类按日志阶段粗估) */
  progress: number
  /** 最近日志尾(最多 6 行, UI 展示) */
  logTail: string[]
  error?: string
  startedAt: string
  finishedAt?: string
}

let current: DeployJob | null = null
let child: ChildProcess | null = null

const HYMT_MODEL_PATH = resolve(process.cwd(), 'mini-services/translate-service/models/hy-mt1.5-1.8b-q4_k_m.gguf')
const HYMT_URL = 'https://hf-mirror.com/tencent/HY-MT1.5-1.8B-GGUF/resolve/main/HY-MT1.5-1.8B-Q4_K_M.gguf'
const HYMT_TOTAL_BYTES = 1_133_080_512 // Q4_K_M 已知大小(HEAD 实测)
const DEPLOY_SCRIPT = resolve(process.cwd(), 'scripts/deploy-libre.sh')

export function getDeployJob(): DeployJob | null {
  return current
}

/** 引擎当前部署状态探测(独立于部署任务, GET 轮询用) */
export async function detectEngines(): Promise<
  Record<PresetEngineId, { deployed: boolean; detail: string }>
> {
  const svc = await checkTranslateService()
  const out = {
    opus: { deployed: false, detail: '服务离线' },
    libre: { deployed: false, detail: '服务离线' },
    hymt: { deployed: false, detail: '服务离线' },
  } as Record<PresetEngineId, { deployed: boolean; detail: string }>
  if (!svc.ok) return out

  const [health] = await Promise.all([
    fetch(`${process.env.TRANSLATE_SERVICE_URL || 'http://127.0.0.1:3016'}/health`)
      .then((r) => r.json() as Promise<Record<string, unknown>>)
      .catch(() => null),
  ])
  if (!health) return out
  const libreMeta = health.libre as { installed?: boolean; ready?: boolean } | undefined
  out.opus = { deployed: health.modelFileExists !== undefined, detail: (health.opusPairs as string[] | undefined)?.join(', ') || '未知' }
  out.libre = {
    deployed: !!libreMeta?.installed,
    detail: libreMeta?.installed ? (libreMeta.ready ? '已就绪' : '已安装(按需拉起)') : '未安装',
  }
  out.hymt = { deployed: health.modelFileExists === true, detail: health.modelFileExists ? '模型已就位' : '模型缺失(需下载 1.1GB)' }
  return out
}

function pushLog(line: string): void {
  if (!current) return
  const t = line.trim().slice(0, 200)
  if (!t) return
  current.logTail = [...current.logTail.slice(-5), t]
}

/** 启动部署(互斥: 同一时刻只允许一个部署任务) */
export async function startDeploy(engine: PresetEngineId): Promise<{ ok: true } | { ok: false; error: string }> {
  if (current?.status === 'running') return { ok: false, error: '已有部署任务进行中' }
  const svc = await checkTranslateService()
  if (!svc.ok) return { ok: false, error: 'translate-service 未运行, 请先启动(mini-services/translate-service)' }

  current = { engine, status: 'running', progress: 0, logTail: [], startedAt: new Date().toISOString() }

  if (engine === 'opus') {
    // 预热触发模型下载(阻塞至完成; transformers.js 内部下载)
    void (async () => {
      try {
        pushLog('[opus] 触发预热翻译, 自动下载模型(~50MB, hf-mirror)...')
        const res = await fetch(`${process.env.TRANSLATE_SERVICE_URL || 'http://127.0.0.1:3016'}/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '你好', from: 'zh', to: 'en', engine: 'opus' }),
          signal: AbortSignal.timeout(600_000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        current.progress = 100
        pushLog('[opus] 模型下载并预热完成')
        current.status = 'done'
        current.finishedAt = new Date().toISOString()
      } catch (e: any) {
        current.status = 'error'
        current.error = e?.message || String(e)
        current.finishedAt = new Date().toISOString()
      }
    })()
    return { ok: true }
  }

  if (engine === 'hymt') {
    if (existsSync(HYMT_MODEL_PATH) && statSync(HYMT_MODEL_PATH).size >= HYMT_TOTAL_BYTES * 0.99) {
      current.status = 'done'
      current.progress = 100
      current.finishedAt = new Date().toISOString()
      pushLog('[hymt] 模型已存在, 无需下载')
      return { ok: true }
    }
    // curl -C - 断点续传(沙箱网络偶断流, 循环续传直至完整)
    const tryDownload = (attempt: number): void => {
      if (!current || current.status !== 'running') return
      pushLog(`[hymt] 下载 GGUF 模型 1.1GB(第 ${attempt} 次尝试, 断点续传)...`)
      child = spawn('curl', ['-sS', '-L', '-C', '-', '--retry', '2', '--max-time', '1800', '-o', HYMT_MODEL_PATH, HYMT_URL], { stdio: ['ignore', 'pipe', 'pipe'] })
      // 进度: 轮询文件大小
      const ticker = setInterval(() => {
        try {
          const size = existsSync(HYMT_MODEL_PATH) ? statSync(HYMT_MODEL_PATH).size : 0
          if (current) current.progress = Math.min(99, Math.round((size / HYMT_TOTAL_BYTES) * 100))
        } catch { /* 文件尚未创建 */ }
      }, 2000)
      child.stderr?.on('data', (d: Buffer) => pushLog(d.toString()))
      child.on('error', (e) => {
        clearInterval(ticker)
        if (current) { current.status = 'error'; current.error = e.message; current.finishedAt = new Date().toISOString() }
      })
      child.on('exit', (code) => {
        clearInterval(ticker)
        if (!current || current.status !== 'running') return
        const size = existsSync(HYMT_MODEL_PATH) ? statSync(HYMT_MODEL_PATH).size : 0
        if (code === 0 && size >= HYMT_TOTAL_BYTES * 0.99) {
          current.progress = 100
          pushLog('[hymt] 模型下载完成, 服务热探测即可使用')
          current.status = 'done'
          current.finishedAt = new Date().toISOString()
        } else if (attempt < 8) {
          tryDownload(attempt + 1)
        } else {
          current.status = 'error'
          current.error = `下载未完成(${Math.round(size / 1048576)}MB/1133MB), 请检查网络后重试`
          current.finishedAt = new Date().toISOString()
        }
      })
    }
    tryDownload(1)
    return { ok: true }
  }

  // libre: 脚本化安装(pip + 模型)
  if (!existsSync(DEPLOY_SCRIPT)) {
    current.status = 'error'
    current.error = '部署脚本缺失: scripts/deploy-libre.sh'
    current.finishedAt = new Date().toISOString()
    return { ok: true }
  }
  child = spawn('bash', [DEPLOY_SCRIPT], { stdio: ['ignore', 'pipe', 'pipe'] })
  pushLog('[libre] 开始安装(pip aliyun 镜像 + argos zh↔en 模型)...')
  let stage = 0
  const dataHandler = (d: Buffer) => {
    const text = d.toString()
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      pushLog(line)
      // 粗略阶段推进: Installing → 已装一半; Downloading/installing model → 80%
      if (/Installing collected|Successfully installed/i.test(line)) stage = Math.max(stage, 60)
      if (/模型|argosmodel|installed packages/i.test(line)) stage = Math.max(stage, 80)
      if (current && stage > current.progress) current.progress = Math.min(95, stage)
    }
  }
  child.stdout?.on('data', dataHandler)
  child.stderr?.on('data', dataHandler)
  child.on('error', (e) => {
    if (current) { current.status = 'error'; current.error = e.message; current.finishedAt = new Date().toISOString() }
  })
  child.on('exit', (code) => {
    if (!current || current.status !== 'running') return
    if (code === 0) {
      current.progress = 100
      pushLog('[libre] 安装完成, 切换引擎即用')
      current.status = 'done'
    } else {
      current.status = 'error'
      current.error = `安装脚本退出码 ${code}, 详见日志`
    }
    current.finishedAt = new Date().toISOString()
  })
  return { ok: true }
}
