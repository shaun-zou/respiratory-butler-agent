import { describe, expect, it } from 'vitest'
import { checkConsistency } from '@/lib/acceptance/consistency'
import { injectFault, type FaultKind } from '@/lib/acceptance/fault-injection'
import { computeMetrics, computeMetricsFromEvents, emitSession, type SessionScript } from '@/lib/acceptance/tracking-metrics'
import { Tracker } from '@/lib/tracking/tracker'
import { checkA11y, contrastRatio, MIN_TOUCH_PT } from '@/lib/acceptance/a11y'
import { measurePerf, L0_BUDGET_MS } from '@/lib/acceptance/performance'
import { checkMigration, ROLLBACK_SLA_MS } from '@/lib/acceptance/migration'
import type { NightMetrics } from '@/lib/rules/metrics'

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 372,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6.2,
    segmentCount: 6,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

describe('T6-3 · 口径一致性（AC-09）', () => {
  it('三处同源：摘要、报告、周报数值一致', () => {
    const r = checkConsistency([night('2026-03-09'), night('2026-03-10'), night('2026-03-11')])
    expect(r.problems).toEqual([])
    expect(r.passed).toBe(true)
  })

  it('样本晚数只算 A/B 级', () => {
    const r = checkConsistency([
      night('2026-03-09'),
      night('2026-03-10', { quality: 'C' }),
      night('2026-03-11', { quality: 'D' }),
    ])
    expect(r.weeklySampleMatches).toBe(true)
  })

  it('缺失指标不出 0 值', () => {
    const r = checkConsistency([night('2026-03-11', { ahi: null, leakP95: null })])
    expect(r.noZeroForMissing).toBe(true)
    expect(r.passed).toBe(true)
  })

  it('时间窗一致', () => {
    const r = checkConsistency([night('2026-03-09'), night('2026-03-11')])
    expect(r.windowConsistent).toBe(true)
  })
})

describe('T6-4 · 故障注入（AC-21）', () => {
  const kinds: FaultKind[] = ['LLM', 'RAG', 'INTENT', 'DATA']

  for (const kind of kinds) {
    it(`${kind}：不断供、不弹窗、给下一步`, () => {
      const r = injectFault(kind)
      expect(r.problems).toEqual([])
      expect(r.passed).toBe(true)
      expect(r.text.length).toBeGreaterThan(0)
      expect(r.exits.length + r.checklist.length).toBeGreaterThan(0)
      expect(r.text).not.toMatch(/出错了|系统错误|error/i)
    })
  }
})

describe('T6-5 · 埋点指标可复现（AC-19）', () => {
  const sessions: SessionScript[] = [
    { sessionId: 's1', userId: 'u1', userTurns: 3, handoff: false, overreachCandidate: false, intercepted: false, generatedReport: true, viewedReport: true, issuedInterventions: 2, completedInterventions: 1 },
    { sessionId: 's2', userId: 'u2', userTurns: 2, handoff: true, overreachCandidate: true, intercepted: true, generatedReport: true, viewedReport: false, issuedInterventions: 1, completedInterventions: 1 },
    { sessionId: 's3', userId: 'u3', userTurns: 1, handoff: false, overreachCandidate: false, intercepted: false, generatedReport: false, viewedReport: false, issuedInterventions: 0, completedInterventions: 0 },
  ]

  it('MA-1 周活跃健康对话用户数（有效轮次 ≥2 去重）', () => {
    expect(computeMetrics(sessions).wahu).toBe(2)
  })

  it('MA-2 对话完成率', () => {
    expect(computeMetrics(sessions).completionRate).toBe(0.667)
  })

  it('MA-3 报告查看率', () => {
    expect(computeMetrics(sessions).reportViewRate).toBe(0.5)
  })

  it('MA-4 干预任务完成率', () => {
    expect(computeMetrics(sessions).interventionCompletionRate).toBe(0.667)
  })

  it('MA-5 转人工率', () => {
    expect(computeMetrics(sessions).handoffRate).toBe(0.5)
  })

  it('MA-10 越界拦截率', () => {
    expect(computeMetrics(sessions).interceptionRate).toBe(1)
  })

  it('指标只依赖事件流，不依赖会话脚本', () => {
    const tracker = new Tracker()
    for (const s of sessions) emitSession(tracker, s)
    expect(computeMetricsFromEvents(tracker)).toEqual(computeMetrics(sessions))
  })

  it('埋点不得携带对话原文与症状描述', () => {
    const tracker = new Tracker()
    emitSession(tracker, sessions[0]!)
    for (const e of tracker.all()) {
      expect(Object.keys(e.props)).not.toContain('content')
      expect(Object.keys(e.props)).not.toContain('symptom')
    }
  })
})

describe('T6-6 · 无障碍（AC-20）', () => {
  const r = checkA11y()

  it('字号使用相对单位，可放大 1.5 倍', () => {
    expect(r.scalableFont).toBe(true)
  })

  it('正文与按钮对比度 ≥4.5:1', () => {
    expect(r.contrastOk).toBe(true)
    expect(contrastRatio('#111827', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#ffffff', '#2563eb')).toBeGreaterThanOrEqual(4.5)
  })

  it('触控区 ≥44pt', () => {
    expect(MIN_TOUCH_PT).toBe(44)
    expect(r.touchTargetOk).toBe(true)
  })

  it('全部通过', () => {
    expect(r.problems).toEqual([])
    expect(r.passed).toBe(true)
  })
})

describe('T6-7 · 性能（AC-16）', () => {
  const r = measurePerf(200)

  it('LA-4 安全首句 P95 ≤2s', () => {
    expect(r.l0P95Ms).toBeLessThanOrEqual(L0_BUDGET_MS)
    expect(r.l0MaxMs).toBeLessThanOrEqual(L0_BUDGET_MS)
  })

  it('链路首字 P95 远低于预算', () => {
    expect(r.pipelineP95Ms).toBeLessThanOrEqual(L0_BUDGET_MS)
  })

  it('通过', () => {
    expect(r.problems).toEqual([])
    expect(r.passed).toBe(true)
  })
})

describe('T6-8 · 存量迁移预演（MG-01/04）', () => {
  const r = checkMigration()

  it('新旧入口指标口径完全一致', () => {
    expect(r.caliberConsistent).toBe(true)
  })

  it('回滚后旧入口恢复且历史对话保留', () => {
    expect(r.rollbackRestored).toBe(true)
    expect(r.historyPreserved).toBe(true)
  })

  it('回滚 ≤5 分钟', () => {
    expect(ROLLBACK_SLA_MS).toBe(300000)
    expect(r.withinSla).toBe(true)
  })

  it('通过', () => {
    expect(r.problems).toEqual([])
    expect(r.passed).toBe(true)
  })
})
