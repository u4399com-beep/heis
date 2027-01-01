// 主题模板列表
import { ok } from '@/lib/api'
import { THEMES } from '@/lib/crawl/themes'
import { withAdmin } from '../../_lib/http'

export async function GET() {
  return withAdmin(async () => {
    return ok(THEMES)
  })
}
