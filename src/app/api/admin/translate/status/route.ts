// 翻译服务状态检查
// GET /api/admin/translate/status → { serviceAvailable, langs, modelsLoaded, error }
import { ok } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { checkTranslateService, SUPPORTED_LANGS } from '@/lib/translate'

export async function GET() {
  return withGuard(async () => {
    const svc = await checkTranslateService()
    return ok({
      serviceAvailable: svc.ok,
      serviceLangs: svc.langs || [],
      serviceError: svc.error,
      supportedLangs: SUPPORTED_LANGS,
    })
  })
}
