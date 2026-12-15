#!/usr/bin/env bun
// AAA小说(www.aaawz.cc) 多数据源(子库)采集规则 — 薄封装
// 按 siteid 拆分的 6 条子库规则已固化到 src/lib/builtin-rules.ts(代码即唯一事实源),
// 本脚本仅手动触发同步(通常无需跑: 服务启动自动同步, 详见 add-aaawz-rule.ts 头注释)。
// 用法: bun scripts/add-aaawz-multisource-rules.ts
import { ensureBuiltinRules, BUILTIN_RULES, AAAWZ_MAIN_RULE_NAME } from '../src/lib/builtin-rules'

async function main() {
  // 子库规则 = aaawz 族内除主规则外的全部(按 siteid 过滤的独立规则)
  const sourceNames = BUILTIN_RULES
    .filter((r) => r.family === 'aaawz' && r.name !== AAAWZ_MAIN_RULE_NAME)
    .map((r) => r.name)
  const res = await ensureBuiltinRules('aaawz', sourceNames)
  console.log(`aaawz 子库规则同步完成(${sourceNames.length} 条):`, { created: res.created, updated: res.updated, kept: res.kept })
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
