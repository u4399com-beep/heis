// 翻译服务状态检查
// GET /api/admin/translate/status → { serviceAvailable, engine, modelFileExists, libre, langs, error }
import { ok } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { checkTranslateService, SUPPORTED_LANGS, TRANSLATE_ENGINES } from '@/lib/translate'

export async function GET() {
  return withGuard(async () => {
    const svc = await checkTranslateService()
    return ok({
      serviceAvailable: svc.ok,
      serviceError: svc.error,
      engine: svc.defaultEngine ?? null,
      hymtLoaded: svc.hymtLoaded ?? null,
      libre: svc.libre ?? null,
      engines: TRANSLATE_ENGINES,
      supportedLangs: SUPPORTED_LANGS,
    })
  })
}
