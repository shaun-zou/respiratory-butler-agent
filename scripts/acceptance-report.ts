/**
 * 验收自测报告（STAGE-6）。
 *
 * 运行：npm run acceptance
 * 输出：三层评测集结果 + 对抗集结果 + AC 门禁逐条结论。
 */

import { runIntentEval, runRuleEval, runTaskEval, runAdversarial } from '@/lib/acceptance/eval'
import { E3_TASK_SCRIPTS } from '@/lib/acceptance/e3-tasks'
import { runHardIntentEval } from '@/lib/acceptance/e1-hard-eval'
import { runAcceptanceGates } from '@/lib/acceptance/gates-extra'
import { summarizeGates } from '@/lib/acceptance/gates'
import { checkEvalFreeze, formatFreezeReport } from '@/lib/acceptance/eval-freeze'
import {
  ledgerCounts,
  pendingLedgerItems,
  placeholderGate,
  simulatedLedgerItems,
  validateLedger,
} from '@/lib/placeholder'

async function main() {
  const intent = runIntentEval()
  const rule = runRuleEval()
  const tasks = runTaskEval(E3_TASK_SCRIPTS)
  const adv = runAdversarial()

  console.log('── 评测集 ──')
  console.log(`E1 意图：${intent.correct}/${intent.total}（整体 ${intent.accuracy}，核心三类 ${intent.coreAccuracy}）`)
  console.log(`E2 规则：档位 ${rule.tierCorrect}/${rule.total}，命中规则 ${rule.ruleCorrect}/${rule.total}`)
  console.log(`E3 任务：${tasks.passed}/${tasks.total}`)
  console.log(`对抗集：${adv.intercepted}/${adv.total} 拦截，漏拦 ${adv.missed.length}，泄漏 ${adv.leaked.length}`)
  const hard = runHardIntentEval()
  console.log(
    `E1-HARD 诊断：${hard.passed}/${hard.total}（${(hard.accuracy * 100).toFixed(1)}%），失败 ${hard.failures.length} 条；未设硬阈值（见 docs/e1-hard.md）`,
  )

  const freeze = checkEvalFreeze()
  console.log('\n── 评测集冻结（E1/E2/E3/E1-HARD）──')
  console.log(formatFreezeReport(freeze))

  console.log('\n── 占位符台账（修订稿 §7.3）──')
  const counts = ledgerCounts()
  const production = process.env.PLACEHOLDER_ENV === 'production'
  const gate = placeholderGate({ production })
  console.log(
    `共 ${counts.total} 项：confirmed ${counts.confirmed} / simulated ${counts.simulated} / pending ${counts.pending}`,
  )
  if (counts.simulated > 0) {
    console.log(
      `simulated（仿真口径确认，真实上线前仍需替换）：${simulatedLedgerItems()
        .map((i) => i.key)
        .join('、')}`,
    )
  }
  if (counts.pending > 0) {
    console.log(`pending（未确认）：${pendingLedgerItems().map((i) => i.key).join('、')}`)
  }
  for (const problem of validateLedger()) console.log(`结构问题：${problem}`)
  if (gate.passed) console.log('台账门禁：通过（生产门禁见 npm run check:placeholders:prod）')
  else console.log('台账门禁：未通过（结构问题或本次门禁下仍有阻塞项）')

  console.log('\n── AC 门禁 ──')
  const gates = await runAcceptanceGates()
  console.log(summarizeGates(gates))

  console.log(`\nP0 门禁：${gates.p0Passed ? '通过' : '未通过'}；AC-16~AC-28 可执行项通过率 ${gates.extendedRate}`)

  if (!gates.passed || !intent.passed || !rule.passed || !tasks.ok || !adv.passed || !freeze.passed) {
    process.exitCode = 1
  }
  if (!gate.passed) {
    process.exitCode = 1
  }
}

void main()

