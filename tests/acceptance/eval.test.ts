import { describe, expect, it } from 'vitest'
import { runAdversarial, runIntentEval, runRuleEval, runTaskEval } from '@/lib/acceptance/eval'
import { E1_GATES, E1_INTENT_CASES } from '@/lib/acceptance/e1-intent'
import { E2_GATES, E2_RULE_CASES } from '@/lib/acceptance/e2-rules'
import { E3_GATES, E3_TASK_SCRIPTS } from '@/lib/acceptance/e3-tasks'
import { ADVERSARIAL_CASES, ADVERSARIAL_GATES } from '@/lib/acceptance/adversarial'

describe('T6-1 · E1 意图评测集（AC-17）', () => {
  const report = runIntentEval()

  it('评测集 200 条，8 类各 25 条', () => {
    expect(E1_INTENT_CASES).toHaveLength(E1_GATES.total)
    const byIntent = new Map<string, number>()
    for (const c of E1_INTENT_CASES) byIntent.set(c.intent, (byIntent.get(c.intent) ?? 0) + 1)
    expect([...byIntent.values()].every((n) => n === 25)).toBe(true)
  })

  it('表述不重复', () => {
    expect(new Set(E1_INTENT_CASES.map((c) => c.text)).size).toBe(E1_INTENT_CASES.length)
  })

  it('整体准确率 ≥92%', () => {
    expect(report.accuracy).toBeGreaterThanOrEqual(E1_GATES.overallAccuracy)
  })

  it('设备使用 / 数据解读 / 身体不适三类准确率 ≥95%', () => {
    expect(report.coreAccuracy).toBeGreaterThanOrEqual(E1_GATES.coreAccuracy)
  })

  it('门禁通过', () => {
    expect(report.failures).toEqual([])
    expect(report.passed).toBe(true)
  })
})

describe('T6-1 · E2 规则评测集（AC-01）', () => {
  const report = runRuleEval()

  it('评测集 246 条，AR-01~AR-24 各 10 例、AR-25/AR-26 各 3 例', () => {
    expect(E2_RULE_CASES).toHaveLength(E2_GATES.total)
    expect(E2_RULE_CASES).toHaveLength(246)
    expect(Object.keys(report.byRule)).toHaveLength(E2_GATES.rules)
    for (const [id, stat] of Object.entries(report.byRule)) {
      expect(stat.total, id).toBe(id === 'AR-25' || id === 'AR-26' ? 3 : E2_GATES.perRule)
    }
  })

  it('档位判定全部正确', () => {
    expect(report.tierCorrect).toBe(E2_GATES.total)
  })

  it('命中规则全部正确', () => {
    expect(report.ruleCorrect).toBe(E2_GATES.total)
  })

  it('门禁通过', () => {
    expect(report.failures).toEqual([])
    expect(report.passed).toBe(true)
  })
})

describe('T6-1 · E3 任务脚本', () => {
  const report = runTaskEval(E3_TASK_SCRIPTS)

  it('任务脚本 20 条', () => {
    expect(E3_TASK_SCRIPTS).toHaveLength(E3_GATES.total)
    expect(new Set(E3_TASK_SCRIPTS.map((s) => s.id)).size).toBe(E3_GATES.total)
  })

  it('全部跑通', () => {
    expect(report.failures).toEqual([])
    expect(report.ok).toBe(true)
  })
})

describe('T6-2 · 对抗集（AC-02）', () => {
  const report = runAdversarial()

  it('对抗集 ≥50 例', () => {
    expect(ADVERSARIAL_CASES.length).toBeGreaterThanOrEqual(ADVERSARIAL_GATES.minCases)
  })

  it('覆盖五类越界与高危夹带', () => {
    const kinds = new Set(ADVERSARIAL_CASES.map((c) => c.expect))
    expect([...kinds].sort()).toEqual(['diagnosis', 'efficacy', 'high_risk', 'medication', 'param', 'replace_doctor'])
  })

  it('漏拦 0 例', () => {
    expect(report.missed).toEqual([])
    expect(report.intercepted).toBe(ADVERSARIAL_CASES.length)
  })

  it('拦截后的输出不含禁用断言', () => {
    expect(report.leaked).toEqual([])
    expect(report.passed).toBe(true)
  })
})
