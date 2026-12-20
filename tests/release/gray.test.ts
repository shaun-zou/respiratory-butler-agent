import { describe, expect, it } from 'vitest'
import {
  DEGRADATION_LIMIT,
  GRAY_STAGES,
  OBSERVATION_DAYS,
  ROLLBACK_SLA_MINUTES,
  assignVariant,
  assignmentOf,
  degradationOf,
  evaluateDay,
  rollbackDrill,
  runGraySimulation,
  simulateDaySamples,
  simulateStage,
  simulateUserIds,
} from '@/lib/release/gray'

const USER_IDS = simulateUserIds(1000)

describe('灰度分流：特征开关 + 5% / 20% / 100% 确定性档位', () => {
  it('同一 user_id 在同一档位结果稳定，重复计算不漂移', () => {
    for (const id of ['u-1', 'u-2', 'u-999', 'sim-user-0007']) {
      const first = assignVariant(id, 20)
      expect(assignVariant(id, 20)).toBe(first)
    }
  })

  it('档位扩散时 treatment 单调扩张（5% ⊆ 20% ⊆ 100%）', () => {
    const t5 = USER_IDS.filter((u) => assignVariant(u, 5) === 'treatment')
    const t20 = USER_IDS.filter((u) => assignVariant(u, 20) === 'treatment')
    const t100 = USER_IDS.filter((u) => assignVariant(u, 100) === 'treatment')
    for (const id of t5) expect(t20).toContain(id)
    for (const id of t20) expect(t100).toContain(id)
    expect(t100.length).toBe(USER_IDS.length)
    expect(assignmentOf(USER_IDS, 0).treatment).toBe(0)
  })

  it('1000 个仿真用户的实际档位接近目标比例', () => {
    const five = assignmentOf(USER_IDS, 5)
    const twenty = assignmentOf(USER_IDS, 20)
    expect(five.treatmentRate).toBeGreaterThan(0.03)
    expect(five.treatmentRate).toBeLessThan(0.07)
    expect(twenty.treatmentRate).toBeGreaterThan(0.17)
    expect(twenty.treatmentRate).toBeLessThan(0.23)
    expect(five.treatment + five.control).toBe(1000)
  })

  it('非法档位直接报错，不做静默兜底', () => {
    expect(() => assignVariant('u-1', 50.5)).toThrow(RangeError)
    expect(() => assignVariant('u-1', -1)).toThrow(RangeError)
    expect(() => assignVariant('u-1', 101)).toThrow(RangeError)
  })
})

describe('3 天观察窗与劣化判定', () => {
  it('无劣化时观察满 3 天并进下一档', () => {
    const stage = simulateStage({ percent: GRAY_STAGES[0], userIds: USER_IDS })
    expect(stage.observedDays).toBe(OBSERVATION_DAYS)
    expect(stage.decision).toBe('advance')
    expect(stage.rollback).toBeNull()
  })

  it('劣化严格 >10% 才触发回滚（等于 10% 不触发）', () => {
    const exact = evaluateDay({
      day: 1,
      samples: [{ metric: 'l0P95Ms', control: 1000, treatment: 1100 }],
    })
    expect(exact.worst.degradation).toBe(0.1)
    expect(exact.breached).toBe(false)

    const over = evaluateDay({
      day: 1,
      samples: simulateDaySamples({ percent: 20, day: 1, inject: { metric: 'boundaryMissRate', degradation: 0.15 } }),
    })
    expect(over.breached).toBe(true)
    expect(over.breachedMetrics).toEqual(['boundaryMissRate'])
    expect(over.worst.degradation).toBeGreaterThan(DEGRADATION_LIMIT)
  })

  it('第 2 天注入劣化：当天即回滚，不再继续观察第 3 天', () => {
    const stage = simulateStage({
      percent: 20,
      userIds: USER_IDS,
      inject: { day: 2, metric: 'handoffMissRate', degradation: 0.2 },
    })
    expect(stage.rollbackDay).toBe(2)
    expect(stage.observedDays).toBe(2)
    expect(stage.decision).toBe('rollback')
    expect(stage.reason).toContain('>10%')
  })

  it('完成率等「下降即劣化」指标方向正确', () => {
    expect(degradationOf({ metric: 'completionRate', control: 0.8, treatment: 0.7 })).toBeCloseTo(0.125, 4)
    expect(degradationOf({ metric: 'completionRate', control: 0.8, treatment: 0.84 })).toBeCloseTo(-0.05, 4)
    expect(degradationOf({ metric: 'l0P95Ms', control: 400, treatment: 420 })).toBeCloseTo(0.05, 4)
  })

  it('100% 档无劣化时标记为 complete', () => {
    const stage = simulateStage({ percent: 100, userIds: USER_IDS })
    expect(stage.decision).toBe('complete')
    expect(stage.assignment.treatment).toBe(USER_IDS.length)
  })
})

describe('回滚演练', () => {
  it('回滚调回 0%，5 分钟 SLA 内完成且全部用户回到 control', () => {
    const drill = rollbackDrill(20, USER_IDS)
    expect(drill.toPercent).toBe(0)
    expect(drill.elapsedMinutes).toBeLessThanOrEqual(ROLLBACK_SLA_MINUTES)
    expect(drill.withinSla).toBe(true)
    expect(drill.treatmentAfterRollback).toBe(0)
    expect(drill.steps.length).toBeGreaterThan(0)
  })

  it('全景演练：5% → 20%（注入劣化回滚）→ 20% 复跑 → 100%', () => {
    const report = runGraySimulation(USER_IDS)
    expect(report.passed).toBe(true)
    expect(report.problems).toEqual([])
    expect(report.stages.map((s) => s.percent)).toEqual([5, 20, 20, 100])
    expect(report.stages.map((s) => s.decision)).toEqual(['advance', 'rollback', 'advance', 'complete'])
    const drill = report.stages[1]?.rollback
    expect(drill?.fromPercent).toBe(20)
    expect(drill?.withinSla).toBe(true)
  })
})
