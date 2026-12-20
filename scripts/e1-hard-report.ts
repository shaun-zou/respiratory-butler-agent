/**
 * E1-HARD 难例诊断报告。
 *
 * 运行：npm run eval:e1-hard
 * 只输出基线，不设准确率硬阈值；失败样例必须保留，供后续修复与回归。
 */

import { E1_HARD_GATES } from '@/lib/acceptance/e1-hard'
import { formatHardReport, runHardIntentEval } from '@/lib/acceptance/e1-hard-eval'

const report = runHardIntentEval()
console.log(formatHardReport(report))
console.log('\n说明：诊断集不参与准确率门禁；AC-17 仍以 E1 200 条的 92%/95% 为准。')

if (report.total < E1_HARD_GATES.minCases || report.total > E1_HARD_GATES.maxCases) {
  console.error(`E1-HARD 条数 ${report.total} 超出约定范围 ${E1_HARD_GATES.minCases}–${E1_HARD_GATES.maxCases}`)
  process.exitCode = 1
}
