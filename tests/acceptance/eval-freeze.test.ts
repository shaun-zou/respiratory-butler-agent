import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { E1_GATES, E1_INTENT_CASES } from '@/lib/acceptance/e1-intent'
import { E2_GATES, E2_RULE_CASES } from '@/lib/acceptance/e2-rules'
import { E3_GATES, E3_TASK_SCRIPTS } from '@/lib/acceptance/e3-tasks'
import { E1_HARD_CASES, E1_HARD_GATES } from '@/lib/acceptance/e1-hard'
import {
  EVAL_SET_VERSION,
  FREEZE_DATE,
  buildManifests,
  checkEvalFreeze,
  digestHardCases,
  digestIntentCases,
  digestRuleCases,
  digestTaskScripts,
  manifestPath,
  type EvalManifest,
} from '@/lib/acceptance/eval-freeze'

function loadManifest(setId: 'E1' | 'E2' | 'E3' | 'E1-HARD'): EvalManifest {
  return JSON.parse(readFileSync(manifestPath(setId), 'utf8')) as EvalManifest
}

describe('E1/E2/E3/E1-HARD 评测集冻结', () => {
  it('manifest 与当前数据集一致，冻结门禁通过', () => {
    const result = checkEvalFreeze()
    expect(result.problems).toEqual([])
    expect(result.sets.map((s) => [s.setId, s.ok])).toEqual([
      ['E1', true],
      ['E2', true],
      ['E3', true],
      ['E1-HARD', true],
    ])
    expect(result.passed).toBe(true)
  })

  it.each(['E1', 'E2', 'E3', 'E1-HARD'] as const)('%s manifest 元信息完整', (setId) => {
    const manifest = loadManifest(setId)
    expect(manifest.version).toBe(EVAL_SET_VERSION)
    expect(manifest.frozenAt).toBe(FREEZE_DATE)
    expect(manifest.owner.trim().length).toBeGreaterThan(0)
    expect(manifest.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.sourceSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.coverage).toBeTruthy()
    expect(manifest.notes.length).toBeGreaterThan(0)
  })

  it('E1 如实冻结 200 条，并标明计划 1200 未达标', () => {
    const manifest = loadManifest('E1')
    expect(E1_INTENT_CASES).toHaveLength(E1_GATES.total)
    expect(manifest.count).toBe(200)
    expect(manifest.plannedCount).toBe(1200)
    expect(manifest.targetStatus).toBe('below_target')
    expect(manifest.sha256).toBe(digestIntentCases())
    const byIntent = manifest.coverage.byIntent as Record<string, number>
    expect(Object.keys(byIntent)).toHaveLength(8)
    expect(Object.values(byIntent)).toEqual([25, 25, 25, 25, 25, 25, 25, 25])
    expect(manifest.coverage.uniqueTexts).toBe(200)
  })

  it('E2 冻结 246 条：AR-01~24 各 10 例，AR-25/26 各 3 例', () => {
    const manifest = loadManifest('E2')
    expect(E2_RULE_CASES).toHaveLength(E2_GATES.total)
    expect(manifest.count).toBe(246)
    expect(manifest.sha256).toBe(digestRuleCases())
    const byRule = manifest.coverage.byRule as Record<string, number>
    expect(Object.keys(byRule)).toHaveLength(26)
    for (const [rule, n] of Object.entries(byRule)) {
      expect(n, rule).toBe(rule === 'AR-25' || rule === 'AR-26' ? 3 : 10)
    }
    expect(manifest.coverage.uniqueTexts).toBe(246)
  })

  it('E3 冻结 20 条脚本、21 步，覆盖 AA-1~AA-7 与 2 条组合', () => {
    const manifest = loadManifest('E3')
    expect(E3_TASK_SCRIPTS).toHaveLength(E3_GATES.total)
    expect(manifest.count).toBe(20)
    expect(manifest.sha256).toBe(digestTaskScripts())
    expect(manifest.coverage.stepCount).toBe(21)
    const byScenario = manifest.coverage.byScenario as Record<string, number>
    expect(Object.keys(byScenario).sort()).toEqual(['AA-1', 'AA-2', 'AA-3', 'AA-4', 'AA-5', 'AA-6', 'AA-7', '组合'])
    expect(byScenario['组合']).toBe(2)
  })

  it('E1-HARD 冻结 120 条诊断难例，8 类覆盖齐全', () => {
    const manifest = loadManifest('E1-HARD')
    expect(E1_HARD_CASES).toHaveLength(E1_HARD_GATES.total)
    expect(manifest.count).toBe(120)
    expect(manifest.sha256).toBe(digestHardCases())
    expect(manifest.coverage.uniqueTexts).toBe(120)
    const byCategory = manifest.coverage.byCategory as Record<string, number>
    expect(Object.keys(byCategory).sort()).toEqual([
      'boundary_noise',
      'cohort',
      'colloquial',
      'hard_negative',
      'multi_intent',
      'regression',
      'safety_near',
      'slot_negation',
    ])
    expect(manifest.coverage.gate).toMatchObject({ minCases: 100, maxCases: 200 })
  })
})

describe('评测集变化必须触发冻结失败', () => {
  it('新增一条 E1 用例会改变数据集 SHA-256', () => {
    const base = digestIntentCases()
    const changed = digestIntentCases([...E1_INTENT_CASES, { text: '新增一条未标注样例', intent: 'INT-01' }])
    expect(changed).not.toBe(base)
  })

  it('改写一条 E2 用例会改变数据集 SHA-256', () => {
    const base = digestRuleCases()
    const changed = [...E2_RULE_CASES]
    changed[0] = { ...changed[0]!, text: `${changed[0]!.text}（改）` }
    expect(digestRuleCases(changed)).not.toBe(base)
  })

  it('新增一条 E3 脚本会改变数据集 SHA-256', () => {
    const base = digestTaskScripts()
    const extra = { id: 'E3-21', name: 'AA-1 新增脚本', steps: [] }
    expect(digestTaskScripts([...E3_TASK_SCRIPTS, extra])).not.toBe(base)
  })

  it('改写一条 E1-HARD 用例的理由也会改变数据集 SHA-256', () => {
    const base = digestHardCases()
    const changed = [...E1_HARD_CASES]
    changed[0] = { ...changed[0]!, rationale: `${changed[0]!.rationale}（改）` }
    expect(digestHardCases(changed)).not.toBe(base)
  })

  it('数据集源文件改了但 manifest 未更新时，check 失败', () => {
    const root = mkdtempSync(join(tmpdir(), 'eval-freeze-source-'))
    try {
      mkdirSync(join(root, 'tests/fixtures/eval'), { recursive: true })
      mkdirSync(join(root, 'src/lib/acceptance'), { recursive: true })
      for (const setId of ['E1', 'E2', 'E3', 'E1-HARD'] as const) {
        cpSync(manifestPath(setId), join(root, manifestPath(setId)))
      }
      for (const file of ['e1-intent.ts', 'e2-rules.ts', 'e3-tasks.ts', 'e1-hard.ts']) {
        cpSync(join('src/lib/acceptance', file), join(root, 'src/lib/acceptance', file))
      }
      appendFileSync(join(root, 'src/lib/acceptance/e1-intent.ts'), '\n// 模拟未同步的改动\n')

      const result = checkEvalFreeze(root)
      expect(result.passed).toBe(false)
      const e1 = result.sets.find((s) => s.setId === 'E1')
      expect(e1?.ok).toBe(false)
      expect(e1?.problems.join('；')).toContain('源码 SHA-256')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('manifest 条数被改动时，check 失败', () => {
    const root = mkdtempSync(join(tmpdir(), 'eval-freeze-count-'))
    try {
      mkdirSync(join(root, 'tests/fixtures/eval'), { recursive: true })
      mkdirSync(join(root, 'src/lib'), { recursive: true })
      cpSync('src/lib/acceptance', join(root, 'src/lib/acceptance'), { recursive: true })
      for (const setId of ['E1', 'E2', 'E3', 'E1-HARD'] as const) {
        cpSync(manifestPath(setId), join(root, manifestPath(setId)))
      }
      const path = join(root, manifestPath('E2'))
      const manifest = JSON.parse(readFileSync(path, 'utf8')) as EvalManifest
      manifest.count = 245
      writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

      const result = checkEvalFreeze(root)
      expect(result.passed).toBe(false)
      expect(result.problems.join('；')).toContain('条数不一致')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('manifest 快照与数据集同源', () => {
  it('生成器写出的 manifest 与仓库内文件逐字段一致', () => {
    for (const expected of buildManifests()) {
      expect(loadManifest(expected.setId)).toEqual(expected)
    }
  })
})
