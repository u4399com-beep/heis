// 后台访问鉴权 — 登录 / 会话状态 / 修改口令 / 登出
// 本路由是唯一不做 withAdmin 包裹的 admin API(登录入口自身必须匿名可达);
// 其余 /api/admin/** 一律经 withAdmin(见 _lib/http.ts) 校验会话 cookie。
// GET    /api/admin/auth → { authed, isDefault }   (登录页探测 / 后台横幅)
// POST   /api/admin/auth { password }              → 登录, Set-Cookie(HttpOnly)
// PUT    /api/admin/auth { oldPassword, newPassword } → 改口令(需已登录, 轮换密钥全端下线)
// DELETE /api/admin/auth                            → 登出(清 cookie)
import { ok, fail, readBody } from '@/lib/api'
import { withGuard, str } from '../../_lib/http'
import {
  AUTH_COOKIE,
  AUTH_PASSWORD_MAX,
  isDefaultPassword,
  verifyPassword,
  changePassword,
  signSessionToken,
  verifySessionToken,
  sessionTokenFromRequest,
} from '@/lib/auth'

const NEW_PASSWORD_MIN = 6

/** 会话 cookie 属性: HttpOnly 防 JS 窃取, SameSite=Lax 防 CSRF, https 下加 Secure */
function sessionCookie(req: Request, token: string, maxAge: number): string {
  const https = new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'
  const parts = [
    `${AUTH_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ]
  if (https) parts.push('Secure')
  return parts.join('; ')
}

export async function GET(req: Request) {
  return withGuard(async () => {
    const authed = await verifySessionToken(sessionTokenFromRequest(req))
    return ok({ authed, isDefault: authed ? await isDefaultPassword() : false })
  })
}

export async function POST(req: Request) {
  return withGuard(async () => {
    const body = await readBody(req)
    const password = str(body.password, AUTH_PASSWORD_MAX)
    if (!password) return fail('请输入访问口令', 400)
    if (!(await verifyPassword(password))) return fail('口令不正确', 401)
    const { token, maxAge } = await signSessionToken()
    const res = ok({ logged: true })
    res.headers.set('Set-Cookie', sessionCookie(req, token, maxAge))
    return res
  })
}

export async function PUT(req: Request) {
  return withGuard(async () => {
    if (!(await verifySessionToken(sessionTokenFromRequest(req)))) return fail('未登录或会话已过期', 401)
    const body = await readBody(req)
    const oldPassword = str(body.oldPassword, AUTH_PASSWORD_MAX)
    const newPassword = str(body.newPassword, AUTH_PASSWORD_MAX)
    if (!oldPassword) return fail('请输入原口令', 400)
    if (newPassword.length < NEW_PASSWORD_MIN) return fail(`新口令至少 ${NEW_PASSWORD_MIN} 位`, 400)
    if (newPassword.length > AUTH_PASSWORD_MAX) return fail('新口令过长', 400)
    const r = await changePassword(oldPassword, newPassword)
    if (!r.ok) return fail(r.error || '修改失败', 400)
    // 轮换后旧令牌已失效, 立即为当前浏览器签发新会话(其余端仍需重新登录 — 预期行为)
    const { token, maxAge } = await signSessionToken()
    const res = ok({ changed: true })
    res.headers.set('Set-Cookie', sessionCookie(req, token, maxAge))
    return res
  })
}

export async function DELETE(req: Request) {
  return withGuard(async () => {
    const res = ok({ loggedOut: true })
    res.headers.set('Set-Cookie', `${AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)
    return res
  })
}
