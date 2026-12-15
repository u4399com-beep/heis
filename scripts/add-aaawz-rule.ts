#!/usr/bin/env bun
// 添加/更新 AAA小说(www.aaawz.cc) 主采集规则 — 薄封装
// 规则配置已固化到 src/lib/builtin-rules.ts(代码即唯一事实源), 本脚本仅手动触发
// 同步(通常无需跑: 服务启动时 instrumentation → ensureSeeded → ensureBuiltinRules
// 会自动补建/升级); 适用于不想重启服务、立即同步的场景。
// 用法: bun scripts/add-aaawz-rule.ts
import { ensureBuiltinRules, AAAWZ_MAIN_RULE_NAME } from '../src/lib/builtin-rules'
import { db } from '../src/lib/db'

async function main() {
  const res = await ensureBuiltinRules('aaawz', [AAAWZ_MAIN_RULE_NAME])
  const rule = await db.rule.findFirst({ where: { name: AAAWZ_MAIN_RULE_NAME }, select: { id: true, enabled: true } })
  console.log('aaawz 主规则同步完成:', { created: res.created, updated: res.updated, kept: res.kept, rule })
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
