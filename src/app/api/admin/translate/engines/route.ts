// 引擎部署向导 — 预设卡片数据 + 部署状态 + 一键部署
// GET  /api/admin/translate/engines → { presets, detected, job }
// POST /api/admin/translate/engines { engine } → 启动部署(409=已有任务)
import { ok, fail, readBody } from '@/lib/api'
import { withGuard } from '../../../_lib/http'
import { ENGINE_PRESETS, isPresetEngine } from '@/lib/engine-presets'
import { detectEngines, getDeployJob, startDeploy } from '@/lib/engine-deploy'

export async function GET() {
  return withGuard(async () => {
    const [detected, job] = await Promise.all([detectEngines(), Promise.resolve(getDeployJob())])
    return ok({ presets: ENGINE_PRESETS, detected, job })
  })
}

export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody<{ engine?: unknown }>(req)
    const engine = body?.engine
    if (!isPresetEngine(engine)) return fail('engine 必须为 opus / libre / hymt', 400)
    const res = await startDeploy(engine)
    if (!res.ok) return fail(res.error, 409)
    return ok({ started: true })
  })
}
