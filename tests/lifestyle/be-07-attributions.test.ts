/**
 * BE-07 · 归因读取与阶段复盘字段（FR-LIFE-13/14）。
 *
 * 走真实 PGlite + DATA-03 迁移，锁定：
 * - `notCausal` 固定 true，固定标注「观察到变化，不构成因果结论」；
 * - 缺失一律 null，并列出 missingFields；不写 0；
 * - 样本 <3 晚只展示趋势；混杂因素 null/[] 语义区分；
 * - 幂等写入、内容变化升 revision；执行段可从打卡计算。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import {
  readLifestyleAttributions,
  saveLifestyleAttributionView,
} from '@/lib/lifestyle/attribution-service'
import { saveLifestyleAttribution } from '@/lib/lifestyle/attributions'
import { generateLifestylePlan } from '@/lib/lifestyle/plan-service'
import { selectLifestyleFactors } from '@/lib/lifestyle/factor-service'
import { checkinLifestyleTask } from '@/lib/lifestyle/checkin-service'
import { CAUSAL_LABELS, assertCompliantLifestyleCopy } from '@/lib/lifestyle/copy'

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

const PERIOD = { periodStart: '2026-03-02', periodEnd: '2026-03-08' }

describe('BE-07 归因读取（FR-LIFE-13）', () => {
  it('缺失字段一律 null：notCausal 固定 true，missingFields 明确列出', async () => {
    const userId = 'u-be07-a-missing'
    const saved = await saveLifestyleAttributionView(db, {
      userId,
      factor: 'position',
      ...PERIOD,
    })
    expect(saved.action).toBe('inserted')
    expect(saved.attribution.notCausal).toBe(true)
    expect(saved.attribution.causalLabel).toBe(CAUSAL_LABELS.insufficient_sample)
    expect(saved.attribution.execution).toBeNull()
    expect(saved.attribution.intermediateMetrics).toBeNull()
    expect(saved.attribution.resultMetrics).toBeNull()
    expect(saved.attribution.sampleNights).toBeNull()
    expect(saved.attribution.executionWeeks).toBeNull()
    expect(saved.attribution.comparable).toBeNull()
    expect(saved.attribution.confounders).toBeNull()
    expect(saved.attribution.conclusion).toBeNull()
    expect(saved.attribution.conclusionLabel).toBeNull()
    expect(saved.attribution.nextAction).toBeNull()
    expect(saved.attribution.review).toBeNull()
    expect(saved.attribution.missingFields).toEqual(
      expect.arrayContaining([
        'execution',
        'intermediateMetrics',
        'resultMetrics',
        'sampleNights',
        'executionWeeks',
        'comparable',
        'confounders',
        'conclusion',
        'conclusionNote',
        'nextAction',
        'review',
      ]),
    )
    expect(saved.attribution.sampleNote).toContain('样本晚数缺失')
    expect(saved.attribution.confoundersNote).toContain('未评估')
    assertCompliantLifestyleCopy(saved.attribution.causalLabel)
    assertCompliantLifestyleCopy(saved.attribution.sampleNote)
    assertCompliantLifestyleCopy(saved.attribution.confoundersNote)
  })

  it('样本 <3 晚只展示趋势；混杂 [] 与 null 语义区分；结论只写观察到/未观察到', async () => {
    const userId = 'u-be07-a-small'
    const saved = await saveLifestyleAttributionView(db, {
      userId,
      factor: 'position',
      ...PERIOD,
      execution: { doneCount: 2, alternativeCount: 1 },
      intermediateMetrics: { supineShare: 0.51 },
      resultMetrics: { ahi: 4.2 },
      sampleNights: 2,
      executionWeeks: 1,
      comparable: false,
      confounders: [],
      conclusion: 'insufficient_sample',
      conclusionNote: '样本 2 晚，只展示趋势',
      nextAction: 'continue',
      review: { completionRate: 0.5 },
    })
    expect(saved.attribution.sampleNote).toContain('不足 3 晚')
    expect(saved.attribution.confounders).toEqual([])
    expect(saved.attribution.confoundersNote).toContain('未记录到混杂因素')
    expect(saved.attribution.conclusionLabel).toBe('样本不足，只展示趋势')
    expect(saved.attribution.nextAction).toBe('continue')
    expect(saved.attribution.missingFields).toEqual([])
    assertCompliantLifestyleCopy(saved.attribution.conclusionLabel!)
    assertCompliantLifestyleCopy(saved.attribution.conclusionNote!)
  })

  it('同内容幂等；内容变化升 revision；按因素读取', async () => {
    const userId = 'u-be07-a-revision'
    const input = {
      userId,
      factor: 'weight' as const,
      ...PERIOD,
      sampleNights: 3,
      conclusion: 'observed' as const,
      conclusionNote: '样本 3 晚，观察到体重记录更规律',
    }
    const first = await saveLifestyleAttributionView(db, input)
    expect(first.attribution.revision).toBe(1)
    const second = await saveLifestyleAttributionView(db, input)
    expect(second.action).toBe('unchanged')
    expect(second.attribution.revision).toBe(1)

    const third = await saveLifestyleAttributionView(db, {
      ...input,
      sampleNights: 4,
      conclusionNote: '样本 4 晚，观察到体重记录更规律',
    })
    expect(third.action).toBe('updated')
    expect(third.attribution.revision).toBe(2)

    await saveLifestyleAttributionView(db, {
      userId,
      factor: 'position',
      periodStart: '2026-03-09',
      periodEnd: '2026-03-15',
    })
    const weightOnly = await readLifestyleAttributions(db, { userId, factor: 'weight' })
    expect(weightOnly).toHaveLength(1)
    expect(weightOnly[0]!.factor).toBe('weight')
    const all = await readLifestyleAttributions(db, { userId })
    expect(all).toHaveLength(2)
  })

  it('执行段可从打卡计算：counts 为真实值，completionRate 有数据才给数值', async () => {
    const userId = 'u-be07-a-execution'
    await selectLifestyleFactors(db, {
      userId,
      factors: [
        { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
      ],
    })
    const plan = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 2, 2, 10, 0, 0),
      weekStart: '2026-03-02',
      primaryFactor: 'position',
      observationFactors: [],
      abilityLevel: 1,
    })
    const task = plan.tasks[0]!
    await checkinLifestyleTask(db, {
      userId,
      taskId: task.id,
      at: new Date(2026, 2, 2, 22, 0, 0),
      checkinDate: '2026-03-02',
      status: 'done',
    })
    await checkinLifestyleTask(db, {
      userId,
      taskId: task.id,
      at: new Date(2026, 2, 3, 22, 0, 0),
      checkinDate: '2026-03-03',
      status: 'not_done',
    })
    const saved = await saveLifestyleAttributionView(db, {
      userId,
      factor: 'position',
      weekStart: '2026-03-02',
      ...PERIOD,
      computeExecutionFromCheckins: true,
      sampleNights: 3,
      conclusion: 'observed',
    })
    expect(saved.attribution.execution).toMatchObject({
      taskCount: 1,
      checkedCount: 2,
      doneCount: 1,
      alternativeCount: 0,
      notDoneCount: 1,
    })
    expect(saved.attribution.execution?.completionRate).toEqual(expect.any(Number))
    expect(saved.attribution.notCausal).toBe(true)
  })

  it('样本晚数门槛：1/2 晚禁止 observed/not_observed（400），3 晚允许', async () => {
    const userId = 'u-be07-a-sample-boundary'
    for (const sampleNights of [1, 2]) {
      await expect(
        saveLifestyleAttributionView(db, {
          userId,
          factor: 'position',
          ...PERIOD,
          sampleNights,
          conclusion: 'observed',
        }),
      ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
      await expect(
        saveLifestyleAttributionView(db, {
          userId,
          factor: 'position',
          ...PERIOD,
          sampleNights,
          conclusion: 'not_observed',
        }),
      ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
    }
    const saved = await saveLifestyleAttributionView(db, {
      userId,
      factor: 'position',
      ...PERIOD,
      sampleNights: 3,
      conclusion: 'observed',
    })
    expect(saved.attribution.sampleNights).toBe(3)
    expect(saved.attribution.conclusion).toBe('observed')
    expect(saved.attribution.conclusionLabel).toBe('观察到变化')
  })

  it('sampleNights=null 也不能写 observed/not_observed；历史脏数据读取归一并清 note', async () => {
    const userId = 'u-be07-a-sample-null'
    await expect(
      saveLifestyleAttributionView(db, {
        userId,
        factor: 'position',
        ...PERIOD,
        sampleNights: null,
        conclusion: 'observed',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
    await expect(
      saveLifestyleAttributionView(db, {
        userId,
        factor: 'position',
        ...PERIOD,
        conclusion: 'not_observed',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })

    // 绕过服务直接写入历史脏数据，读取时也必须归一，不能返回「观察到变化」
    await saveLifestyleAttribution(db, {
      userId,
      factor: 'position',
      ...PERIOD,
      sampleNights: null,
      conclusion: 'observed',
      conclusionNote: '样本缺失但写了观察到变化',
    })
    const [view] = await readLifestyleAttributions(db, { userId, factor: 'position' })
    expect(view!.sampleNights).toBeNull()
    expect(view!.conclusion).toBe('insufficient_sample')
    expect(view!.conclusionLabel).toBe('样本不足，只展示趋势')
    expect(view!.conclusionNote).toBeNull()
    expect(view!.sampleNote).toContain('样本晚数缺失')
  })

  it('causalLabel 按结论返回四态，不再对所有结论固定「观察到变化」', async () => {
    const cases: Array<{
      sampleNights: number | null
      conclusion: 'observed' | 'not_observed' | 'cannot_attribute' | null
      label: string
    }> = [
      { sampleNights: 3, conclusion: 'observed', label: CAUSAL_LABELS.observed },
      { sampleNights: 3, conclusion: 'not_observed', label: CAUSAL_LABELS.not_observed },
      { sampleNights: 3, conclusion: 'cannot_attribute', label: CAUSAL_LABELS.cannot_attribute },
      // 样本 null 或 <3：即使调用方写了 cannot_attribute，也只回到 insufficient_sample
      { sampleNights: 2, conclusion: 'cannot_attribute', label: CAUSAL_LABELS.insufficient_sample },
      { sampleNights: null, conclusion: null, label: CAUSAL_LABELS.insufficient_sample },
      // 样本够但没有结论：不代替用户下结论，标为无法单独归因
      { sampleNights: 4, conclusion: null, label: CAUSAL_LABELS.cannot_attribute },
    ]
    expect(
      new Set([
        CAUSAL_LABELS.observed,
        CAUSAL_LABELS.not_observed,
        CAUSAL_LABELS.insufficient_sample,
        CAUSAL_LABELS.cannot_attribute,
      ]).size,
    ).toBe(4)

    for (const [index, item] of cases.entries()) {
      const day = String(index + 1).padStart(2, '0')
      const saved = await saveLifestyleAttributionView(db, {
        userId: 'u-be07-a-label-four',
        factor: 'position',
        periodStart: `2026-05-${day}`,
        periodEnd: `2026-05-${String(index + 7).padStart(2, '0')}`,
        sampleNights: item.sampleNights,
        conclusion: item.conclusion,
      })
      expect(saved.attribution.causalLabel).toBe(item.label)
      expect(saved.attribution.notCausal).toBe(true)
      assertCompliantLifestyleCopy(saved.attribution.causalLabel)
      expect(saved.attribution.causalLabel).toContain('不构成因果结论')
    }
  })

  it('执行段按 periodStart/periodEnd 计算，不读取当前时刻', async () => {
    const userId = 'u-be07-a-execution-period'
    await selectLifestyleFactors(db, {
      userId,
      factors: [
        { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
      ],
    })
    const plan = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 2, 2, 10, 0, 0),
      weekStart: '2026-03-02',
      primaryFactor: 'position',
      observationFactors: [],
      abilityLevel: 1,
    })
    const task = plan.tasks[0]!
    await checkinLifestyleTask(db, {
      userId,
      taskId: task.id,
      at: new Date(2026, 2, 2, 22, 0, 0),
      checkinDate: '2026-03-02',
      status: 'done',
    })
    await checkinLifestyleTask(db, {
      userId,
      taskId: task.id,
      at: new Date(2026, 2, 3, 22, 0, 0),
      checkinDate: '2026-03-03',
      status: 'not_done',
    })
    const saved = await saveLifestyleAttributionView(db, {
      userId,
      factor: 'position',
      weekStart: '2026-03-02',
      periodStart: '2026-03-02',
      periodEnd: '2026-03-03',
      computeExecutionFromCheckins: true,
      sampleNights: 2,
      conclusion: 'insufficient_sample',
    })
    expect(saved.attribution.execution).toMatchObject({
      taskCount: 1,
      expectedTaskDays: 2,
      checkedCount: 2,
      doneCount: 1,
      notDoneCount: 1,
      completionRate: 0.5,
    })
  })

  it('计算执行段时计划不存在：返回 plan_not_found，不补 0', async () => {
    await expect(
      saveLifestyleAttributionView(db, {
        userId: 'u-be07-a-noplan',
        factor: 'position',
        weekStart: '2026-03-02',
        ...PERIOD,
        computeExecutionFromCheckins: true,
      }),
    ).rejects.toThrow(/周计划不存在/)
  })

  it('归因结论枚举只写观察到/未观察到；不写因果定论', async () => {
    const userId = 'u-be07-a-conclusions'
    const labels: string[] = []
    for (const [index, conclusion] of ['observed', 'not_observed', 'cannot_attribute'].entries()) {
      const saved = await saveLifestyleAttributionView(db, {
        userId,
        factor: 'position',
        periodStart: `2026-04-0${index + 1}`,
        periodEnd: `2026-04-0${index + 7}`,
        sampleNights: 3,
        conclusion: conclusion as 'observed' | 'not_observed' | 'cannot_attribute',
      })
      labels.push(saved.attribution.conclusionLabel!)
      assertCompliantLifestyleCopy(saved.attribution.conclusionLabel!)
    }
    expect(labels).toEqual(['观察到变化', '未观察到变化', '本期无法单独归因'])
    expect(labels.join('')).not.toMatch(/因为|导致|引起|造成|所以/)
  })
})
