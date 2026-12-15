#!/usr/bin/env bun
// 久久小说下载网(www.ijjxsxzw.com) 采集规则 — 薄封装
// 规则配置已固化到 src/lib/builtin-rules.ts(代码即唯一事实源), 本脚本仅手动触发
// 同步(通常无需跑: 服务启动时自动补建/升级)。
// 用法: bun scripts/seed-rule-ijjxs.ts
import { ensureBuiltinRules } from '../src/lib/builtin-rules'
import { db } from '../src/lib/db'

const IJJ_RULE_NAME = '久久小说下载网(www.ijjxsxzw.com)·全站列表采集'

async function main() {
  const res = await ensureBuiltinRules('ijjxs')
  const rule = await db.rule.findFirst({ where: { name: IJJ_RULE_NAME }, select: { id: true, enabled: true } })
  console.log('久久小说规则同步完成:', { created: res.created, updated: res.updated, kept: res.kept, rule })
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
