// 翻译服务状态检查
// GET /api/admin/translate/status → { serviceAvailable, engine, modelFileExists, langs, error }
import { ok } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { checkTranslateService, SUPPORTED_LANGS, TRANSLATE_SERVICE_URL } from '@/lib/translate'

export async function GET() {
  return withGuard(async () => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 3000)
    let svc = { ok: false, error: 'service unreachable' } as { ok: boolean; error?: string; langs?: string[] }
    let engine: string | null = null
    let modelFileExists: boolean | null = null
    try {
      const res = await fetch(`${TRANSLATE_SERVICE_URL}/health`, { signal: ctrl.signal })
      clearTimeout(timer)
      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; langs?: string[]; defaultEngine?: string; modelFileExists?: boolean }
        svc = { ok: !!json.ok, langs: json.langs }
        engine = json.defaultEngine ?? null
        modelFileExists = json.modelFileExists ?? null
      } else {
        svc = { ok: false, error: `HTTP ${res.status}` }
      }
    } catch (e: any) {
      clearTimeout(timer)
      svc = { ok: false, error: e?.message || 'service unreachable' }
    }
    return ok({
      serviceAvailable: svc.ok,
      serviceError: svc.error,
      engine,
      modelFileExists,
      supportedLangs: SUPPORTED_LANGS,
    })
  })
}
