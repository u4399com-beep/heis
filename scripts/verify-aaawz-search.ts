#!/usr/bin/env bun
// aaawz v3 规则引擎级验证: sanitize 白名单 → POST multipart fetchPage → parseList
// 结果解析(resultSelector/resultFields/resultUrl const 模板) → 书名精确匹配
import { db } from '../src/lib/db'
import { parseRuleConfig, type RuleConfig } from '../src/lib/crawl/types'
import { fetchPage } from '../src/lib/crawl/fetcher'
import { parseList } from '../src/lib/crawl/parser'

async function main() {
  const rule = await db.rule.findFirst({ where: { name: 'AAA小说(www.aaawz.cc)·首页列表采集' } })
  if (!rule) throw new Error('规则不存在')
  const cfg = parseRuleConfig(rule.config) as RuleConfig
  const sr = cfg.search
  if (!sr?.enabled) throw new Error('search 段缺失(消毒丢失?)')
  console.log('消毒后 search 段:', JSON.stringify({ method: sr.method, bodyFields: sr.bodyFields, selector: sr.resultSelector, fields: Object.keys(sr.resultFields || {}), title: sr.resultTitle }))

  const keyword = '十日终焉'
  const isPost = sr.method === 'POST' && !!sr.bodyFields
  const searchUrl = isPost ? sr.urlTemplate : sr.urlTemplate.replace('{keyword}', encodeURIComponent(keyword))
  const httpForm = isPost
    ? Object.fromEntries(Object.entries(sr.bodyFields!).map(([k, v]) => [k, v.replace('{keyword}', keyword)]))
    : undefined

  console.log(`POST fetchPage: ${searchUrl} form=${JSON.stringify(httpForm)}`)
  const sres = await fetchPage(searchUrl, {
    engine: 'http', uaMode: 'rotate', autoCookie: true, referer: true, timeout: 30000, retries: 2,
    ...(httpForm ? { httpMethod: 'POST' as const, httpForm } : {}),
  })
  console.log('响应: blocked=', sres.blocked, 'engine=', sres.engine, 'len=', sres.html.length)

  const parsedSearch = parseList(sres.html, searchUrl, {
    enabled: true,
    ...(sr.resultSelector ? { itemSelector: sr.resultSelector } : {}),
    fields: { ...(sr.resultFields || {}), url: sr.resultUrl, ...(sr.resultTitle ? { title: sr.resultTitle } : {}) },
  } as any, ['url'])
  console.log(`解析结果: ${parsedSearch.items.length} 条`)
  for (const it of parsedSearch.items.slice(0, 6)) {
    console.log(`  [${it.fields.title}] → ${it.fields.url}`)
  }
  const hits = parsedSearch.items.map((it) => ({ url: it.fields.url || '', title: it.fields.title || '' })).filter((it) => it.url)
  const exact = hits.find((it) => it.title && it.title.trim() === keyword)
  console.log('\n精确命中:', exact ? `${exact.title} → ${exact.url}` : '(无)', `| 首条: ${hits[0]?.title} → ${hits[0]?.url?.slice(0, 70)}`)
  if (!exact) throw new Error('书名精确匹配失败')
  console.log('\n✅ 引擎级验证通过')
}

main().then(() => process.exit(0)).catch((e) => { console.error('FAIL:', e); process.exit(1) })
