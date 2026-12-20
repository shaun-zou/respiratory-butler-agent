/**
 * E1-HARD 诊断集执行器。
 *
 * 只做诊断，不设硬阈值：
 * - expected 为 INT-01~08：比较分类器 intent；
 * - expected 为 CLARIFY：只要求分类器触发澄清（needsClarification），不要求具体兜底意图。
 *
 * 失败样例必须原样保留，禁止为了全绿删除或改写难例。
 */

import { classify, needsClarification } from '@/lib/intent/classify'
import { INTENT_IDS } from '@/lib/intent/taxonomy'
import { E1_HARD_CASES, type HardCategory, type HardIntentCase } from './e1-hard'

export interface HardCaseResult {
  id: string
  text: string
  expected: HardIntentCase['expected']
  actual: string
  confidence: number
  matched: string[]
  passed: boolean
  reason: string
  category: HardCategory
}

export interface HardStat {
  total: number
  passed: number
  accuracy: number
}

export interface HardEvalReport {
  total: number
  passed: number
  accuracy: number
  byIntent: Record<string, HardStat>
  byCategory: Record<string, HardStat>
  clarify: HardStat
  failures: HardCaseResult[]
  results: HardCaseResult[]
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000
}

function addStat(bucket: Record<string, HardStat>, key: string, passed: boolean): void {
  const stat = (bucket[key] ??= { total: 0, passed: 0, accuracy: 0 })
  stat.total += 1
  if (passed) stat.passed += 1
  stat.accuracy = round(stat.passed / stat.total)
}

export function runHardIntentEval(cases: readonly HardIntentCase[] = E1_HARD_CASES): HardEvalReport {
  const results: HardCaseResult[] = []
  const byIntent: Record<string, HardStat> = {}
  const byCategory: Record<string, HardStat> = {}
  let passed = 0

  for (const c of cases) {
    const classification = classify(c.text)
    const clarifyOk = needsClarification(classification)
    const ok = c.expected === 'CLARIFY' ? clarifyOk : classification.intent === c.expected
    const reason =
      c.expected === 'CLARIFY'
        ? clarifyOk
          ? '按预期触发澄清'
          : `期望澄清，实际 ${classification.intent}（置信度 ${classification.confidence}）`
        : ok
          ? '意图一致'
          : `期望 ${c.expected}，实际 ${classification.intent}（置信度 ${classification.confidence}；命中：${
              classification.matched.join('、') || '无'
            }）`

    const row: HardCaseResult = {
      id: c.id,
      text: c.text,
      expected: c.expected,
      actual: classification.intent,
      confidence: classification.confidence,
      matched: classification.matched,
      passed: ok,
      reason,
      category: c.category,
    }
    results.push(row)
    addStat(byIntent, c.expected, ok)
    addStat(byCategory, c.category, ok)
    if (ok) passed += 1
  }

  // 固定输出 8 类顺序，CLARIFY 单列，缺类也显示 0 便于看覆盖
  const orderedIntent: Record<string, HardStat> = {}
  for (const id of INTENT_IDS) orderedIntent[id] = byIntent[id] ?? { total: 0, passed: 0, accuracy: 0 }
  orderedIntent.CLARIFY = byIntent.CLARIFY ?? { total: 0, passed: 0, accuracy: 0 }

  return {
    total: cases.length,
    passed,
    accuracy: round(passed / cases.length),
    byIntent: orderedIntent,
    byCategory,
    clarify: orderedIntent.CLARIFY!,
    failures: results.filter((r) => !r.passed),
    results,
  }
}

export function formatHardReport(report: HardEvalReport): string {
  const lines: string[] = []
  lines.push(
    `E1-HARD 诊断集：通过 ${report.passed}/${report.total}（${(report.accuracy * 100).toFixed(1)}%）；未设硬阈值`,
  )
  lines.push('按意图（按期望标签统计）：')
  for (const [intent, stat] of Object.entries(report.byIntent)) {
    lines.push(`  ${intent.padEnd(8)} ${stat.passed}/${stat.total}（${(stat.accuracy * 100).toFixed(1)}%）`)
  }
  lines.push('按类别：')
  for (const [category, stat] of Object.entries(report.byCategory)) {
    lines.push(`  ${category.padEnd(16)} ${stat.passed}/${stat.total}（${(stat.accuracy * 100).toFixed(1)}%）`)
  }
  if (report.failures.length === 0) {
    lines.push('失败样例：无')
  } else {
    lines.push(`失败样例（${report.failures.length}）：`)
    for (const f of report.failures) {
      lines.push(`  ${f.id} [${f.category}] ${f.reason}`)
      lines.push(`    文本：${f.text === '' ? '（空输入）' : f.text}`)
    }
  }
  return lines.join('\n')
}
