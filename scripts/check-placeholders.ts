/**
 * 占位符台账门禁（修订稿 §7.3 13 项，开发计划 §7.1）。
 *
 * 用法：
 *   npm run check:placeholders                       # 本地/预发：打印台账状态；仅台账结构不合法时失败
 *   npm run check:placeholders:prod                  # 生产门禁：pending > 0 直接失败（exit 1）
 *   tsx scripts/check-placeholders.ts --env=production
 *   PLACEHOLDER_ENV=production npm run check:placeholders
 *
 * 退出码：0 通过；1 台账结构有问题，或生产环境下仍有 pending 项。
 * `npm run acceptance` 也会调用同一判定（见 scripts/acceptance-report.ts）。
 */

import {
  PLACEHOLDER_LEDGER,
  ledgerCounts,
  pendingLedgerItems,
  placeholderGate,
} from '@/lib/placeholder'

function resolveProduction(argv: readonly string[]): boolean {
  return (
    argv.includes('--env=production') ||
    process.env.PLACEHOLDER_ENV === 'production' ||
    process.env.NODE_ENV === 'production'
  )
}

function main(): void {
  const production = resolveProduction(process.argv.slice(2))
  const counts = ledgerCounts()

  console.log(`── 占位符台账（${production ? '生产门禁' : '本地'}）──`)
  for (const item of PLACEHOLDER_LEDGER) {
    const mark = item.status === 'confirmed' ? '✔ confirmed' : '· pending  '
    console.log(`${mark}  ${item.key} = ${item.currentValue}（${item.owner}）`)
  }
  console.log(
    `\n共 ${counts.total} 项：confirmed ${counts.confirmed} / pending ${counts.pending}` +
      (counts.pending > 0 ? `（${pendingLedgerItems().map((i) => i.key).join('、')}）` : ''),
  )

  const gate = placeholderGate({ production })
  if (gate.problems.length > 0) {
    console.log(`\n台账结构问题：${gate.problems.join('；')}`)
  }
  if (production && gate.pending.length > 0) {
    console.log('\n生产门禁未通过：占位符台账仍有 pending 项，is_placeholder 不能满足「计数为 0」。')
  }

  if (!gate.passed) {
    process.exitCode = 1
    return
  }
  console.log('\n门禁通过。')
}

main()
