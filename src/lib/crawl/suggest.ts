// ============================================================
// 搜索引擎下拉关键词聚合
// 百度 / 必应 / 搜狗 / 360 / DuckDuckGo 下拉建议
// 作为书籍辅助标签/关联词, 独立访问页面均指向主书籍信息页
// ============================================================
import { fetchBinary } from './fetcher'

interface SuggestEngine {
  name: string
  url: (kw: string) => string
  parse: (body: string) => string[]
}

const ENGINES: SuggestEngine[] = [
  {
    name: 'baidu',
    url: (kw) => `https://www.baidu.com/sugrec?prod=pc&wd=${encodeURIComponent(kw)}`,
    parse: (body) => {
      try {
        const j = JSON.parse(body)
        return (j.g || []).map((x: any) => x.q).filter((s: any) => typeof s === 'string')
      } catch { return [] }
    },
  },
  {
    name: 'bing',
    url: (kw) => `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(kw)}`,
    parse: (body) => {
      try {
        const j = JSON.parse(body)
        return Array.isArray(j?.[1]) ? j[1].filter((s: any) => typeof s === 'string') : []
      } catch { return [] }
    },
  },
  {
    name: 'sogou',
    url: (kw) => `https://www.sogou.com/sugproxy/sug?action=get&encode=utf-8&query=${encodeURIComponent(kw)}`,
    parse: (body) => {
      try {
        const j = JSON.parse(body)
        return (j?.data || []).map((x: any) => (typeof x === 'string' ? x : x?.word || x?.q)).filter(Boolean)
      } catch { return [] }
    },
  },
  {
    name: 'so360',
    url: (kw) => `https://sug.so.360.cn/suggest?word=${encodeURIComponent(kw)}&encode=utf-8`,
    parse: (body) => {
      try {
        const j = JSON.parse(body.replace(/^[^(]*\(/, '').replace(/\);?\s*$/, ''))
        return (j?.s || j?.data || []).map((x: any) => (typeof x === 'string' ? x : x?.word)).filter(Boolean)
      } catch { return [] }
    },
  },
  {
    name: 'ddg',
    url: (kw) => `https://duckduckgo.com/ac/?q=${encodeURIComponent(kw)}&type=list`,
    parse: (body) => {
      try {
        const j = JSON.parse(body)
        if (Array.isArray(j) && Array.isArray(j?.[1])) return j[1]
        if (Array.isArray(j)) return j.map((x: any) => x?.phrase).filter(Boolean)
        return []
      } catch { return [] }
    },
  },
]

export interface SuggestResult {
  engine: string
  words: string[]
  ok: boolean
}

/** 聚合多引擎下拉词
 *  P1 反反爬(26-C #9): 新增可选 proxyUrl 参数 —— 5 个搜索引擎(百度/必应/搜狗/360/DDG)
 *  下拉词经 fetchBinary 直连, 原实现透出真实 IP, 百本书任务 = 500 搜索引擎请求从单
 *  IP 易被搜索引擎限速封禁。runner 侧把规则 fetchConfig.proxyUrl 透传到此, fetchBinary
 *  走代理 IP 出口(与采集主链路同款 pickProxyFor 代理池); 不传时维持原直连形态, 零回归。
 *  P1-7(39-A #7): 5 引擎并发改为错峰并发 —— 原 Promise.all(ENGINES.map(...)) 同 IP 同时
 *  打 5 个搜索引擎, 5 个并发请求从同一源 IP 同毫秒发出, 搜索引擎侧易聚类为 bot 限速封禁。
 *  改为每引擎起始时间错峰 i×200ms, 5 引擎在 0/200/400/600/800ms 分批发出, 仍并发但
 *  时间分布去自相关(单 IP 短时 5 引擎拉散到 1s 内, 不再是同毫秒突发 5 请求) */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function fetchSuggestKeywords(
  keyword: string,
  perEngineLimit = 12,
  proxyUrl?: string
): Promise<SuggestResult[]> {
  const results: SuggestResult[] = await Promise.all(
    ENGINES.map(async (eng, i) => {
      // P1-7(39-A #7): 错峰起始 —— 5 引擎在 0/200/400/600/800ms 分批发出, 防同毫秒突发
      if (i > 0) await sleep(i * 200)
      try {
        const res = await fetchBinary(eng.url(keyword), {
          engine: 'http',
          timeout: 8000,
          retries: 0,
          referer: false,
          uaMode: 'rotate',
          // P1(26-C #9): 透传 proxyUrl, 让 fetchBinary 走代理出口 IP, 不暴露真实 IP 给
          // 5 个搜索引擎; undefined 时 fetcher 走默认直连(零回归)
          ...(proxyUrl ? { proxyUrl } : {}),
        })
        if (!res) return { engine: eng.name, words: [], ok: false }
        const body = res.buf.toString('utf-8')
        const words = eng.parse(body)
          .map((w) => String(w).trim())
          .filter((w) => w && w.length <= 50 && !/^https?:/.test(w))
        return { engine: eng.name, words: words.slice(0, perEngineLimit), ok: words.length > 0 }
      } catch {
        return { engine: eng.name, words: [], ok: false }
      }
    })
  )
  return results
}

/** 去重合并 + 相关度过滤(保留含主词的 + 高频关联词) */
export function mergeSuggestWords(
  bookName: string,
  results: SuggestResult[],
  limit = 25
): string[] {
  const freq = new Map<string, number>()
  for (const r of results) {
    for (const w of r.words) {
      const k = w.trim()
      if (!k) continue
      freq.set(k, (freq.get(k) || 0) + 1)
    }
  }
  const scored = Array.from(freq.entries()).map(([word, count]) => {
    let score = count * 10
    if (word.includes(bookName)) score += 30
    if (word === bookName) score += 20
    return { word, score }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => s.word)
}
