// 翻译引擎切换(运行时, 无需重启服务)
// PUT /api/admin/translate/engine { engine: 'opus' | 'hymt' | 'libre' }
//   opus — OPUS-MT(快速, CPU ~100字/s, 质量一般)
//   hymt — 腾讯混元 HY-MT1.5-1.8B GGUF(高质量, 专名保留, CPU 1.8B 约 5-8字/s)
//   libre — LibreTranslate(本地自托管, Argos-MT, 质量与 opus 同档, 首次切换需拉起进程)
import { ok, fail } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { TRANSLATE_SERVICE_URL, isTranslateEngine } from '@/lib/translate'

export async function PUT(req: Request) {
  return withGuard(async () => {
    let body: { engine?: unknown }
    try {
      body = await req.json()
    } catch {
      return fail('invalid JSON body')
    }
    const engine = body?.engine
    if (!isTranslateEngine(engine)) return fail('engine 必须为 opus / hymt / libre', 400)

    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 10_000)
    try {
      const res = await fetch(`${TRANSLATE_SERVICE_URL}/engine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine }),
        signal: ctrl.signal,
      })
      const json = (await res.json()) as {
        ok?: boolean
        error?: string
        defaultEngine?: string
        previous?: string
        libreBooting?: boolean
      }
      if (!res.ok || json.error) return fail(json.error || `服务返回 HTTP ${res.status}`, 502)
      return ok({
        engine: json.defaultEngine,
        previous: json.previous,
        libreBooting: json.libreBooting === true,
      })
    } catch (e: any) {
      return fail(`翻译服务不可达: ${e?.message || e}`, 503)
    } finally {
      clearTimeout(timer)
    }
  })
}
