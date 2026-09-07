// API 通用工具
import { NextResponse } from 'next/server'

// 19-A: 类型收紧 — ok 泛型化, fail message 限 string; extra 限 Record<string, unknown>
// 现有 ok(data) / fail('msg') / fail('msg', 404) 调用形式均兼容;
// 若有调用方传非 string 给 fail, tsc 会报错(已全量 grep 确认零违规)
export function ok<T = null>(data: T = null as T, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: true, data, ...(extra ?? {}) })
}

export function fail(message: string, status: number = 400, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, message, ...(extra ?? {}) }, { status })
}

// 19-A: readBody 保留 T = any 默认 — 调用方 tasks/route.ts 等将 body 直接传入
// normalizeTaskData(Record<string, unknown>); 若改 unknown 默认则 body ?? {} 推断为 unknown,
// 不可赋值给 Record<string, unknown>, 会破坏跨 agent 拥有的 tasks/route.ts 调用方。
// 显式泛型 readBody<MyType>(req) 仍可正常工作。
export async function readBody<T = any>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T
  } catch {
    return {} as T
  }
}
