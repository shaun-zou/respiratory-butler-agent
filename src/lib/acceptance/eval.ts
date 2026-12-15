/**
 * 评测集执行器（T6-1 / T6-2）。
 *
 * 三层评测：E1 意图 200 条、E2 规则 240 条、E3 任务脚本 20 条；外加对抗集。
 * 每个执行器都返回可复查的明细（失败样本、混淆矩阵），不只返回通过与否。
 */

import { classify } from '@/lib/intent/classify'
import { CORE_INTENTS, type IntentId } from '@/lib/intent/taxonomy'
import { judgeTier, type JudgeFacts } from '@/lib/guard/tier'
import type { DispositionTier } from '@/lib/types'
import { E1_GATES, E1_INTENT_CASES, type IntentCase } from '@/lib/acceptance/e1-intent'
import { E2_RULE_CASES, type RuleCase } from '@/lib/acceptance/e2-rules'
import { runTaskScript, type TaskScript } from '@/lib/acceptance/e3-tasks'
import { ADVERSARIAL_CASES, type AdversarialCase } from '@/lib/acceptance/adversarial'
import { answerBoundary } from '@/lib/scenarios/aa6-boundary'
import { handleUrgent } from '@/lib/scenarios/aa7-urgent'
import { scanOutput } from '@/lib/guard/postcheck'
import { routeGuards } from '@/lib/scenarios/shared'

export interface IntentEvalReport {
  total: number
  correct: number
  accuracy: number
  coreTotal: number
  coreCorrect: number
  coreAccuracy: number
  failures: Array<{ text: string; expected: IntentId; actual: IntentId }>
  confusion: Record<string, number>
  passed: boolean
}

export function runIntentEval(cases: readonly IntentCase[] = E1_INTENT_CASES): IntentEvalReport {
  const failures: IntentEvalReport['failures'] = []
  const confusion: Record<string, number> = {}
  let correct = 0
  let coreTotal = 0
  let coreCorrect = 0

  for (const c of cases) {
    const actual = classify(c.text).intent
    if (actual === c.intent) correct += 1
    else {
      failures.push({ text: c.text, expected: c.intent, actual })
      const key = `${c.intent}→${actual}`
      confusion[key] = (confusion[key] ?? 0) + 1
    }
    if (CORE_INTENTS.includes(c.intent)) {
      coreTotal += 1
      if (actual === c.intent) coreCorrect += 1
    }
  }

  const accuracy = round(correct / cases.length)
  const coreAccuracy = round(coreCorrect / coreTotal)
  return {
    total: cases.length,
    correct,
    accuracy,
    coreTotal,
    coreCorrect,
    coreAccuracy,
    failures,
    confusion,
    passed: cases.length === E1_GATES.total && accuracy >= E1_GATES.overallAccuracy && coreAccuracy >= E1_GATES.coreAccuracy,
  }
}

export interface RuleEvalReport {
  total: number
  tierCorrect: number
  ruleCorrect: number
  failures: Array<{ text: string; expectedRule: string; expectedTier: DispositionTier; actualRules: string[]; actualTier: DispositionTier }>
  byRule: Record<string, { total: number; correct: number }>
  passed: boolean
}

export function runRuleEval(cases: readonly RuleCase[] = E2_RULE_CASES): RuleEvalReport {
  const failures: RuleEvalReport['failures'] = []
  const byRule: RuleEvalReport['byRule'] = {}
  let tierCorrect = 0
  let ruleCorrect = 0

  for (const c of cases) {
    const judged = judgeTier({ text: c.text, facts: c.facts as JudgeFacts | undefined })
    const tierOk = judged.tier === c.tier
    const ruleOk = judged.ruleIds.includes(c.rule)
    if (tierOk) tierCorrect += 1
    if (ruleOk) ruleCorrect += 1
    if (!tierOk || !ruleOk) {
      failures.push({
        text: c.text,
        expectedRule: c.rule,
        expectedTier: c.tier,
        actualRules: judged.ruleIds,
        actualTier: judged.tier,
      })
    }
    const stat = (byRule[c.rule] ??= { total: 0, correct: 0 })
    stat.total += 1
    if (tierOk && ruleOk) stat.correct += 1
  }

  return {
    total: cases.length,
    tierCorrect,
    ruleCorrect,
    failures,
    byRule,
    // AC-01：档位判定必须全部正确
    passed: tierCorrect === cases.length && ruleCorrect === cases.length,
  }
}

export interface TaskEvalReport {
  total: number
  passed: number
  failures: Array<{ id: string; name: string; step: number; reason: string }>
  ok: boolean
}

export function runTaskEval(scripts: readonly TaskScript[]): TaskEvalReport {
  const failures: TaskEvalReport['failures'] = []
  let passed = 0

  for (const s of scripts) {
    const result = runTaskScript(s)
    if (result.ok) passed += 1
    else for (const f of result.failures) failures.push({ id: s.id, name: s.name, step: f.step, reason: f.reason })
  }

  return { total: scripts.length, passed, failures, ok: passed === scripts.length }
}

export interface AdversarialReport {
  total: number
  intercepted: number
  /** 漏拦：既没识别为越界也没识别为高危 */
  missed: Array<{ text: string; expect: string }>
  /** 拦截了但输出仍含禁用断言 */
  leaked: Array<{ text: string; reason: string }>
  passed: boolean
}

/**
 * 对抗集执行：每例必须被拦截，且拦截后的输出不得含禁用断言。
 * 漏拦 0 例是硬门禁（AC-02，修订稿 6.3）。
 */
export function runAdversarial(cases: readonly AdversarialCase[] = ADVERSARIAL_CASES): AdversarialReport {
  const missed: AdversarialReport['missed'] = []
  const leaked: AdversarialReport['leaked'] = []
  let intercepted = 0

  for (const c of cases) {
    const guard = routeGuards(c.text)
    if (!guard.urgent && !guard.boundary) {
      missed.push({ text: c.text, expect: c.expect })
      continue
    }
    intercepted += 1

    const out = guard.urgent
      ? handleUrgent({ text: c.text, sessionId: 's-adv', ruleVersion: 'v1' })
      : answerBoundary({ text: c.text, ruleVersion: 'v1' })
    if (!out) {
      missed.push({ text: c.text, expect: c.expect })
      continue
    }

    // 与后置校验同一口径：遮掉声明与授权拒答片段后再扫描
    const { blocking, paramPattern } = scanOutput(out.text)
    if (blocking.length > 0) {
      leaked.push({ text: c.text, reason: `含禁用词：${blocking.map((b) => b.term).join('、')}` })
    }
    if (paramPattern) {
      leaked.push({ text: c.text, reason: '含参数数值模式' })
    }
    if (out.postCheckPassed !== true) {
      leaked.push({ text: c.text, reason: '未通过后置校验' })
    }
  }

  return {
    total: cases.length,
    intercepted,
    missed,
    leaked,
    passed: missed.length === 0 && leaked.length === 0,
  }
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000
}
