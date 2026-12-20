/**
 * 评测集冻结检查（E1/E2/E3/E1-HARD）。
 *
 * 运行：
 *   npm run eval:freeze:check    校验 manifest 与数据集一致（不一致 exit 1）
 *   npm run eval:freeze:write    数据集变更并完成版本升级后，重写 manifest
 */

import { checkEvalFreeze, formatFreezeReport, writeEvalManifests } from '@/lib/acceptance/eval-freeze'

const write = process.argv.includes('--write')

if (write) {
  const paths = writeEvalManifests()
  console.log(`已重写 manifest：${paths.join('、')}`)
}

const result = checkEvalFreeze()
console.log('── 评测集冻结（E1/E2/E3/E1-HARD）──')
console.log(formatFreezeReport(result))
if (result.passed) {
  console.log('冻结门禁：通过（manifest 与数据集一致）')
} else {
  console.error(`冻结门禁：未通过（${result.problems.length} 项）`)
  process.exitCode = 1
}
