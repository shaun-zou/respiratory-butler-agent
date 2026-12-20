/**
 * DATA-02：血氧低于阈值分钟推导（M2-1）。
 *
 * 覆盖：阈值来自 thresholds（不硬编码）、严格低于、缺失/解析失败/无能力不出 0、
 * 夜级聚合、分档联动与 AA-4 取数来源。
 */

import { describe, expect, it } from 'vitest'
import {
  SPO2_SAMPLE_MINUTES,
  deriveNightSpo2LowMinutes,
  deriveSpo2LowMinutes,
} from '@/lib/rules/spo2'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { gradeNight, type GradeInput } from '@/lib/rules/grade'
import { simulateNight } from '@/lib/telemetry/simulator'
import { DEFAULT_THRESHOLDS, THRESHOLD_PROVENANCE } from '@/lib/rules/thresholds'
import { PARSE_ERROR, UNSUPPORTED, type Spo2Sample } from '@/lib/telemetry/fields'
import { buildMorningSummary } from '@/lib/scenarios/aa4-morning'

const NIGHT = '2026-03-12'

function samples(values: Array<number | typeof UNSUPPORTED | typeof PARSE_ERROR>): Spo2Sample[] {
  const base = new Date(`${NIGHT}T23:00:00.000Z`).getTime()
  return values.map((spo2, i) => ({ at: new Date(base + i * 60000), spo2 }))
}

function lowNight(seed = 11) {
  return simulateNight({
    kind: 'normal',
    nightDate: NIGHT,
    deviceSn: 'SIM-001',
    model: 'SIM-100',
    seed,
    spo2Profile: 'low',
  })
}

function normalNight(seed = 11) {
  return simulateNight({ kind: 'normal', nightDate: NIGHT, deviceSn: 'SIM-001', model: 'SIM-100', seed })
}

const GOOD: GradeInput = {
  usageMinutes: 420,
  adherenceOk: true,
  ahi: 3.6,
  leakP95: 18,
  spo2LowMinutes: 0,
  quality: 'A',
  complianceOk: true,
}

describe('阈值来源（不硬编码）', () => {
  it('默认阈值取 confirmed 的 spo2LowThreshold', () => {
    expect(DEFAULT_THRESHOLDS.spo2LowThreshold).toBe(88)
    expect(THRESHOLD_PROVENANCE.spo2LowThreshold).toBe('confirmed')
  })

  it('严格低于阈值才计入，恰好等于 88 不算', () => {
    const r = deriveSpo2LowMinutes(samples([88, 87.9, 88.1, 87]))
    expect(r.status).toBe('ok')
    expect(r.minutes).toBe(2)
    expect(r.threshold).toBe(DEFAULT_THRESHOLDS.spo2LowThreshold)
  })

  it('阈值参数只影响判定，不改全局配置', () => {
    const r = deriveSpo2LowMinutes(samples([89, 88, 87]), { threshold: 90 })
    expect(r.minutes).toBe(3)
    expect(DEFAULT_THRESHOLDS.spo2LowThreshold).toBe(88)
  })

  it('单个样本代表 1 分钟', () => {
    expect(SPO2_SAMPLE_MINUTES).toBe(1)
  })
})

describe('缺失与异常不出数值', () => {
  it('无样本 → no_samples，分钟为 null 而不是 0', () => {
    const r = deriveSpo2LowMinutes([])
    expect(r.status).toBe('no_samples')
    expect(r.minutes).toBeNull()
  })

  it('全部 unsupported → unsupported，分钟为 null', () => {
    const r = deriveSpo2LowMinutes(samples([UNSUPPORTED, UNSUPPORTED]))
    expect(r.status).toBe('unsupported')
    expect(r.minutes).toBeNull()
  })

  it('出现 parse_error → 整夜不出数值', () => {
    const r = deriveSpo2LowMinutes(samples([95, PARSE_ERROR, PARSE_ERROR]))
    expect(r.status).toBe('parse_error')
    expect(r.minutes).toBeNull()
  })

  it('部分 unsupported 但仍有有效样本时只统计有效样本', () => {
    const r = deriveSpo2LowMinutes(samples([UNSUPPORTED, 87, 90]))
    expect(r.status).toBe('ok')
    expect(r.minutes).toBe(1)
    expect(r.sampleMinutes).toBe(2)
  })
})

describe('夜级推导', () => {
  it('低氧夜累计 14 分钟低于 88%', () => {
    const r = deriveNightSpo2LowMinutes(lowNight())
    expect(r.status).toBe('ok')
    expect(r.minutes).toBe(14)
  })

  it('正常夜累计 0 分钟（真实 0，不是缺失）', () => {
    const r = deriveNightSpo2LowMinutes(normalNight())
    expect(r.status).toBe('ok')
    expect(r.minutes).toBe(0)
  })

  it('无血氧能力机型 → unsupported', () => {
    const segs = simulateNight({
      kind: 'unsupported',
      nightDate: NIGHT,
      deviceSn: 'SIM-001',
      model: 'SIM-BASIC',
      seed: 12,
    })
    const r = deriveNightSpo2LowMinutes(segs)
    expect(r.status).toBe('unsupported')
    expect(r.minutes).toBeNull()
  })

  it('空段 → no_samples', () => {
    expect(deriveNightSpo2LowMinutes([]).status).toBe('no_samples')
  })
})

describe('computeNightMetrics 接入', () => {
  it('低氧夜字段为推导值', () => {
    const m = computeNightMetrics(NIGHT, lowNight())
    expect(m.quality).toBe('A')
    expect(m.spo2LowMinutes).toBe(14)
  })

  it('正常夜字段为 0', () => {
    expect(computeNightMetrics(NIGHT, normalNight()).spo2LowMinutes).toBe(0)
  })

  it('无能力机型写 unsupported，不写 0', () => {
    const segs = simulateNight({
      kind: 'normal',
      nightDate: NIGHT,
      deviceSn: 'SIM-001',
      model: 'SIM-BASIC',
      seed: 12,
    })
    const m = computeNightMetrics(NIGHT, segs)
    expect(m.spo2LowMinutes).toBe(UNSUPPORTED)
    expect(m.spo2LowMinutes).not.toBe(0)
  })

  it('DQ-D 脏夜写 parse_error，且不出分档', () => {
    const segs = simulateNight({
      kind: 'dirty',
      nightDate: NIGHT,
      deviceSn: 'SIM-001',
      model: 'SIM-100',
      seed: 13,
    })
    const m = computeNightMetrics(NIGHT, segs)
    expect(m.quality).toBe('D')
    expect(m.spo2LowMinutes).toBe(PARSE_ERROR)
    expect(
      gradeNight({
        usageMinutes: m.usageMinutes,
        adherenceOk: m.adherenceOk,
        ahi: m.ahi,
        leakP95: m.leakP95,
        spo2LowMinutes: m.spo2LowMinutes,
        quality: m.quality,
      }).grade,
    ).toBeNull()
  })

  it('样本不足（C 级）不出低氧分钟', () => {
    const segs = simulateNight({
      kind: 'short',
      nightDate: NIGHT,
      deviceSn: 'SIM-001',
      model: 'SIM-100',
      seed: 14,
    })
    const m = computeNightMetrics(NIGHT, segs)
    expect(m.quality).toBe('C')
    expect(m.spo2LowMinutes).toBeNull()
  })

  it('同夜两次重算结果一致', () => {
    expect(computeNightMetrics(NIGHT, lowNight())).toEqual(computeNightMetrics(NIGHT, lowNight()))
  })
})

describe('分档联动（grade）', () => {
  it('达到 confirmed 阈值 12 分钟触发 ACTION；11 分钟不触发', () => {
    const at = gradeNight({ ...GOOD, spo2LowMinutes: DEFAULT_THRESHOLDS.spo2LowMinutes })
    expect(at.grade).toBe('ACTION')
    expect(at.reasons.some((r) => r.code === 'SPO2_LOW')).toBe(true)

    const below = gradeNight({ ...GOOD, spo2LowMinutes: DEFAULT_THRESHOLDS.spo2LowMinutes - 1 })
    expect(below.grade).toBe('GOOD')
  })

  it.each([UNSUPPORTED, PARSE_ERROR, null, undefined] as const)(
    '缺失表示 %s 不触发血氧 ACTION',
    (v) => {
      const r = gradeNight({ ...GOOD, spo2LowMinutes: v })
      expect(r.grade).toBe('GOOD')
      expect(r.reasons.some((x) => x.code === 'SPO2_LOW')).toBe(false)
    },
  )

  it('AA-4 直接取 metrics.spo2LowMinutes，无需手写参数', () => {
    const metrics = computeNightMetrics(NIGHT, lowNight())
    const summary = buildMorningSummary({ nightDate: NIGHT, metrics })
    expect(summary.grade).toBe('ACTION')
    expect(summary.reasons.some((r) => r.code === 'SPO2_LOW')).toBe(true)
  })
})
