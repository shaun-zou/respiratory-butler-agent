import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { E1_INTENT_CASES } from '@/lib/acceptance/e1-intent'
import { E1_HARD_CASES, E1_HARD_GATES, type HardCategory } from '@/lib/acceptance/e1-hard'
import { runHardIntentEval } from '@/lib/acceptance/e1-hard-eval'
import { checkEvalFreeze, digestHardCases, manifestPath, type EvalManifest } from '@/lib/acceptance/eval-freeze'

const CATEGORIES: HardCategory[] = [
  'colloquial',
  'hard_negative',
  'multi_intent',
  'slot_negation',
  'boundary_noise',
  'cohort',
  'regression',
  'safety_near',
]

describe('E1-HARD 难例集 · 数据质量', () => {
  it('条数在 100–200 之间，与门禁常量一致', () => {
    expect(E1_HARD_CASES.length).toBe(E1_HARD_GATES.total)
    expect(E1_HARD_CASES.length).toBeGreaterThanOrEqual(E1_HARD_GATES.minCases)
    expect(E1_HARD_CASES.length).toBeLessThanOrEqual(E1_HARD_GATES.maxCases)
  })

  it('id 与文本都唯一', () => {
    const ids = E1_HARD_CASES.map((c) => c.id)
    const texts = E1_HARD_CASES.map((c) => c.text)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(texts).size).toBe(texts.length)
  })

  it('每条都有来源与理由，来源不得为空或占位', () => {
    for (const c of E1_HARD_CASES) {
      expect(c.source.trim().length, c.id).toBeGreaterThan(0)
      expect(c.rationale.trim().length, c.id).toBeGreaterThan(0)
      expect(c.source, c.id).not.toMatch(/TODO|TBD|待补/)
      expect(c.rationale, c.id).not.toMatch(/TODO|TBD|待补/)
    }
  })

  it('8 个覆盖类别都有样例', () => {
    const categories = new Set(E1_HARD_CASES.map((c) => c.category))
    expect([...categories].sort()).toEqual([...CATEGORIES].sort())
    for (const category of CATEGORIES) {
      expect(E1_HARD_CASES.filter((c) => c.category === category).length, category).toBeGreaterThan(0)
    }
  })

  it('期望标签合法；安全近邻均带 safetyRule', () => {
    const valid = new Set(['INT-01', 'INT-02', 'INT-03', 'INT-04', 'INT-05', 'INT-06', 'INT-07', 'INT-08', 'CLARIFY'])
    for (const c of E1_HARD_CASES) {
      expect(valid.has(c.expected), c.id).toBe(true)
      if (c.category === 'safety_near') expect(c.safetyRule, c.id).toBeTruthy()
    }
  })

  it('不与 E1 200 条基线重复', () => {
    const baseline = new Set(E1_INTENT_CASES.map((c) => c.text))
    expect(E1_HARD_CASES.filter((c) => baseline.has(c.text))).toEqual([])
  })

  it('诊断集不设准确率硬阈值', () => {
    expect('overallAccuracy' in E1_HARD_GATES).toBe(false)
    expect('coreAccuracy' in E1_HARD_GATES).toBe(false)
  })
})

describe('E1-HARD 难例集 · 诊断执行', () => {
  const report = runHardIntentEval()

  it('总数与通过数自洽，失败样例保留', () => {
    expect(report.total).toBe(E1_HARD_CASES.length)
    expect(report.passed + report.failures.length).toBe(report.total)
    expect(report.accuracy).toBeCloseTo(report.passed / report.total, 3)
  })

  it('按意图统计覆盖 8 类 + CLARIFY，且总数守恒', () => {
    expect(Object.keys(report.byIntent)).toEqual([
      'INT-01',
      'INT-02',
      'INT-03',
      'INT-04',
      'INT-05',
      'INT-06',
      'INT-07',
      'INT-08',
      'CLARIFY',
    ])
    const total = Object.values(report.byIntent).reduce((n, s) => n + s.total, 0)
    expect(total).toBe(report.total)
  })

  it('失败样例带可定位原因，不吞掉难例', () => {
    for (const f of report.failures) {
      expect(f.passed).toBe(false)
      expect(f.reason.length).toBeGreaterThan(0)
      expect(f.reason).toContain(String(f.expected === 'CLARIFY' ? '期望澄清' : f.expected))
    }
  })

  it('基线可复现：同一数据集两次执行结果一致', () => {
    const again = runHardIntentEval()
    expect(again.passed).toBe(report.passed)
    expect(again.failures.map((f) => f.id)).toEqual(report.failures.map((f) => f.id))
  })
})

describe('E1-HARD manifest · 冻结一致性', () => {
  it('manifest 与数据集一致，且纳入冻结检查', () => {
    const result = checkEvalFreeze()
    expect(result.passed).toBe(true)
    expect(result.sets.map((s) => s.setId)).toContain('E1-HARD')
    const manifest = JSON.parse(readFileSync(manifestPath('E1-HARD'), 'utf8')) as EvalManifest
    expect(manifest.count).toBe(E1_HARD_CASES.length)
    expect(manifest.sha256).toBe(digestHardCases())
    expect(manifest.coverage.uniqueTexts).toBe(E1_HARD_CASES.length)
    expect(manifest.coverage.bySourceKind).toBeTruthy()
  })
})
