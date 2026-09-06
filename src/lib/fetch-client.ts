// ============================================================
// fetch-client — 统一的信封式 ({ ok, data, message }) fetch 客户端
// 同时被 admin/components/helpers.ts 的 `request` 与
// public/components/data.ts 的 `get` 复用, 消除两份近乎相同的实现。
//
// 行为契约:
// - 任何非 ok 信封或 json 解析失败一律 throw Error(message);
// - ok=true 但 data 缺失亦视为格式错误(防后端误回 { ok: true });
// - 调用方 try/catch 后 toast.error(e.message) 即可, 无需重复 unwrap。
// ============================================================

export interface Envelope<T> {
  ok: boolean
  data: T
  message?: string
}

/**
 * 拉取并解包 { ok, data, message } 信封; 失败 throw Error, 调用方自行 toast。
 * 默认 cache: 'no-store'(可经 init 覆盖); 透传 init.headers / body / method 等。
 */
export async function fetchEnvelope<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init })
  let json: Envelope<T> | null = null
  try {
    json = (await res.json()) as Envelope<T>
  } catch {
    throw new Error(`服务响应异常 (${res.status})`)
  }
  if (!json || typeof json.ok !== 'boolean') throw new Error('服务响应格式错误')
  if (!json.ok || json.data === undefined) throw new Error(json.message || '操作失败')
  return json.data
}
