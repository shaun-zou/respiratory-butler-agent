/**
 * 占位符台账门禁（修订稿 §7.3 13 项，开发计划 §7.1）。
 *
 * 三态：confirmed（已确认）/ simulated（仿真口径确认，真实上线前仍需替换）/ pending（未确认）。
 * 门禁语义：
 *   - demo/仿真门禁：只把 pending 视为失败，simulated 放行；
 *   - 生产门禁：pending 与 simulated 都视为失败。
 *
 * 用法：
 *   npm run check:placeholders                       # demo/仿真门禁：simulated 放行，pending>0 失败
 *   npm run check:placeholders:prod                  # 生产门禁：simulated/pending 均失败（exit 1）
 *   tsx scripts/check-placeholders.ts --env=production
 *   PLACEHOLDER_ENV=production npm run check:placeholders
 *
 * 退出码：0 通过；1 台账结构有问题，或本次门禁下仍有阻塞项。
 * `npm run acceptance` 也会调用同一判定（见 scripts/acceptance-report.ts）。
 */

import { PLACEHOLDER_LEDGER, ledgerCounts, placeholderGate } from '@/lib/placeholder'

const STATUS_MARK: Record<string, string> = {
  confirmed: '✔ confirmed',
  simulated: '△ simulated',
  pending: '· pending  ',
}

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

  console.log(`── 占位符台账（${production ? '生产门禁' : 'demo/仿真门禁'}）──`)
  for (const item of PLACEHOLDER_LEDGER) {
    console.log(`${STATUS_MARK[item.status] ?? item.status}  ${item.key} = ${item.currentValue}（${item.owner}）`)
  }
  console.log(
    `\n共 ${counts.total} 项：confirmed ${counts.confirmed} / simulated ${counts.simulated} / pending ${counts.pending}`,
  )

  const gate = placeholderGate({ production })
  if (gate.problems.length > 0) {
    console.log(`\n台账结构问题：${gate.problems.join('；')}`)
  }
  if (production && gate.simulated.length > 0) {
    console.log(
      `\n生产门禁未通过：simulated ${gate.simulated.length} 项待真实值替换（${gate.simulated
        .map((i) => i.key)
        .join('、')}）。`,
    )
  }
  if (gate.pending.length > 0) {
    console.log(
      `\n${production ? '生产' : 'demo/仿真'}门禁未通过：pending ${gate.pending.length} 项未确认（${gate.pending
        .map((i) => i.key)
        .join('、')}）。`,
    )
  }

  if (!gate.passed) {
    process.exitCode = 1
    return
  }
  console.log(
    production
      ? '\n生产门禁通过。'
      : `\n门禁通过（simulated ${gate.simulated.length} 项按仿真口径放行，生产门禁仍需替换）。`,
  )
}

main()
