/**
 * BE-07 · 因素选择与主攻因素（FR-LIFE-01、FR-LIFE-07~11）。
 *
 * 走真实 PGlite + DATA-03 迁移，锁定：
 * - 医嘱重点优先；多候选有 rank 才排序；无 rank 不自行计算权重；
 * - 有效数据不足 3 晚不下主攻；单晚孤例/设备不支持不进入主攻；
 * - 用户拒绝写 excluded 且不进入主攻/观察；观察项最多 2 个；
 * - 同内容幂等、10 并发同键只落 1 行；六类因素 × 3 级微任务库齐全。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { loadFactorSelection, selectLifestyleFactors } from '@/lib/lifestyle/factor-service'
import {
  LIFESTYLE_FACTOR_ORDER,
  LIFESTYLE_TASK_LIBRARY,
  factorCatalog,
  listLibraryTasks,
} from '@/lib/lifestyle/library'
import { assertCompliantLifestyleCopy } from '@/lib/lifestyle/copy'
import type { FactorAssessmentInput } from '@/lib/lifestyle/factor-service'

let db: Db
let close: () => Promise<void>

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
})

afterAll(async () => {
  await close()
})

function item(over: Partial<FactorAssessmentInput> & Pick<FactorAssessmentInput, 'factor'>): FactorAssessmentInput {
  return {
    signal: 'present',
    evidenceNights: 5,
    actionable: true,
    rank: null,
    doctorPriority: false,
    ...over,
  }
}

describe('BE-07 因素选择（FR-LIFE-01）', () => {
  it('医嘱重点优先：即使 rank 更高也先做医嘱因素，观察项最多 2 个', async () => {
    const result = await selectLifestyleFactors(db, {
      userId: 'u-be07-f1-doctor',
      factors: [
        item({ factor: 'weight', rank: 1 }),
        item({ factor: 'position', rank: 3, doctorPriority: true, source: 'doctor' }),
        item({ factor: 'alcohol_sedative', rank: 2 }),
        item({ factor: 'sleep_regularity', rank: 4 }),
      ],
    })
    expect(result.primaryFactor).toBe('position')
    expect(result.rankingSource).toBe('doctor')
    expect(result.observationFactors).toEqual(['weight', 'alcohol_sedative'])
    expect(result.selectionReason).toContain('体位')
    expect(result.parkedNote).toContain('其他因素')
    expect(result.persisted.total).toBe(4)
  })

  it('有效数据不足 3 晚：不下主攻结论，只保留观察项，selectionReason 为 null', async () => {
    const result = await selectLifestyleFactors(db, {
      userId: 'u-be07-f1-insufficient',
      factors: [
        item({ factor: 'weight', evidenceNights: 2 }),
        item({ factor: 'position', signal: 'insufficient', evidenceNights: 1 }),
      ],
    })
    expect(result.primaryFactor).toBeNull()
    expect(result.observationFactors).toEqual(['weight', 'position'])
    expect(result.selectionReason).toBeNull()
    expect(result.parkedNote).toContain('有效数据不足 3 晚')
    expect(result.rankingSource).toBe('none')
  })

  it('多候选且都无 rank：不自行计算权重，rankNote 明确待确认', async () => {
    const result = await selectLifestyleFactors(db, {
      userId: 'u-be07-f1-norank',
      factors: [
        item({ factor: 'weight' }),
        item({ factor: 'position' }),
      ],
    })
    expect(result.primaryFactor).toBeNull()
    expect(result.rankingSource).toBe('none')
    expect(result.rankNote).toContain('未由本服务计算')
    expect(result.observationFactors).toHaveLength(2)
  })

  it('多个医嘱重点且都无 rank：不静默按因素码取舍，保留 rankNote', async () => {
    const result = await selectLifestyleFactors(db, {
      userId: 'u-be07-f1-doctor-norank',
      factors: [
        item({ factor: 'weight', doctorPriority: true, source: 'doctor' }),
        item({ factor: 'position', doctorPriority: true, source: 'doctor' }),
      ],
    })
    expect(result.primaryFactor).toBeNull()
    expect(result.rankingSource).toBe('none')
    expect(result.rankNote).toContain('未由本服务计算')
  })

  it('多候选有已确认 rank：取最小位次；同内容第二次幂等', async () => {
    const input = {
      userId: 'u-be07-f1-rank',
      factors: [
        item({ factor: 'weight', rank: 2 }),
        item({ factor: 'position', rank: 1 }),
        item({ factor: 'exercise_timing', rank: 3 }),
      ],
    }
    const first = await selectLifestyleFactors(db, input)
    expect(first.primaryFactor).toBe('position')
    expect(first.rankingSource).toBe('caller')
    expect(first.observationFactors).toEqual(['weight', 'exercise_timing'])

    const second = await selectLifestyleFactors(db, input)
    expect(second.persisted.inserted).toBe(0)
    expect(second.persisted.updated).toBe(0)
    expect(second.persisted.unchanged).toBe(3)
  })

  it('单晚孤例/设备不支持不进入主攻；用户拒绝写 excluded 且保留留痕', async () => {
    const result = await selectLifestyleFactors(db, {
      userId: 'u-be07-f1-excluded',
      factors: [
        item({ factor: 'weight', signal: 'single_night', evidenceNights: 1 }),
        item({ factor: 'position', signal: 'unsupported', evidenceNights: null }),
        item({ factor: 'alcohol_sedative', excluded: true, excludedUntil: '2027-03-31', excludedReason: '用户明确不愿记录饮酒' }),
        item({ factor: 'sleep_regularity', rank: 1 }),
      ],
    })
    expect(result.primaryFactor).toBe('sleep_regularity')
    expect(result.observationFactors).toEqual(['weight'])
    const excluded = result.factors.find((row) => row.factor === 'alcohol_sedative')!
    expect(excluded.role).toBe('excluded')
    expect(excluded.excludedUntil).toBe('2027-03-31')
    const position = result.factors.find((row) => row.factor === 'position')!
    expect(position.role).toBe('not_selected')
    expect(position.evidenceNights).toBeNull()
  })

  it('未在本批传入的旧观察项会降为 not_selected，观察项不会超过 2 个', async () => {
    const userId = 'u-be07-f1-stale'
    await selectLifestyleFactors(db, {
      userId,
      factors: [
        item({ factor: 'weight', rank: 1 }),
        item({ factor: 'position', rank: 2 }),
        item({ factor: 'sleep_regularity', rank: 3 }),
      ],
    })
    const next = await selectLifestyleFactors(db, {
      userId,
      factors: [item({ factor: 'weight', rank: 1 })],
    })
    expect(next.primaryFactor).toBe('weight')
    expect(next.observationFactors).toEqual([])
    const selection = await loadFactorSelection(db, userId)
    expect(selection.factors.filter((row) => row.role === 'observation')).toHaveLength(0)
  })

  it('10 并发同键写入收敛：每个因素只落 1 行', async () => {
    const userId = 'u-be07-f1-concurrent'
    const input = {
      userId,
      factors: [item({ factor: 'weight', rank: 1 }), item({ factor: 'position', rank: 2 })],
    }
    const results = await Promise.all(
      Array.from({ length: 10 }, () => selectLifestyleFactors(db, input)),
    )
    expect(results).toHaveLength(10)
    const selection = await loadFactorSelection(db, userId)
    expect(selection.factors).toHaveLength(2)
    expect(selection.primaryFactor).toBe('weight')
  })
})

describe('BE-07 微任务库（FR-LIFE-03/07~11）', () => {
  it('六类因素各有 3 级任务，键唯一，且不含品牌/链接/疗效承诺', () => {
    expect(LIFESTYLE_FACTOR_ORDER).toHaveLength(6)
    expect(LIFESTYLE_TASK_LIBRARY).toHaveLength(18)
    const keys = new Set(LIFESTYLE_TASK_LIBRARY.map((task) => task.taskKey))
    expect(keys.size).toBe(18)
    for (const factor of LIFESTYLE_FACTOR_ORDER) {
      const levels = listLibraryTasks(factor).map((task) => task.abilityLevel).sort()
      expect(levels).toEqual([1, 2, 3])
    }
    for (const task of LIFESTYLE_TASK_LIBRARY) {
      expect(task.actionText).not.toMatch(/https?:|品牌|链接/)
      expect(task.itemType ?? '').not.toMatch(/https?:|品牌|链接/)
      assertCompliantLifestyleCopy(task.actionText)
      assertCompliantLifestyleCopy(task.fallbackAction)
    }
  })

  it('目录回显六类因素与行为边界，不含诊断或排序结论', () => {
    const catalog = factorCatalog()
    expect(catalog).toHaveLength(6)
    for (const entry of catalog) {
      expect(entry.levels).toHaveLength(3)
      expect(entry.boundaries.length).toBeGreaterThan(0)
      expect(entry.label).not.toMatch(/确诊|严重|治愈/)
    }
  })
})
