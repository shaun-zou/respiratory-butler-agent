/**
 * P1 复核回归：读取侧跳过 spo2_samples 解析时，DQ 必须沿用落库结论。
 *
 * 背景：P1-2 让窗口内非目标夜不解析原始样本；若只看现场字段，
 * 「仅样本级解析失败」的夜会从 D 误升为 A，抬高 sampleNights。
 * 这里锁定：落库 quality / quality_reasons 参与 DQ，且样本晚数不含 C/D。
 */

import { describe, expect, it } from 'vitest'
import { assessQuality } from '@/lib/rules/quality'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { sampleNightsOf } from '@/lib/scenarios/aa4-morning'
import { simulateNight } from '@/lib/telemetry/simulator'
import { PARSE_ERROR, type TelemetrySegment } from '@/lib/telemetry/fields'

const NIGHT = '2026-03-12'

function cleanNight(): TelemetrySegment[] {
  return simulateNight({
    kind: 'normal',
    nightDate: NIGHT,
    deviceSn: 'SIM-001',
    model: 'SIM-100',
    seed: 11,
  })
}

/** 聚合字段干净，只在原始样本里注入一个 parse_error */
function sampleParseErrorNight(): TelemetrySegment[] {
  const segments = cleanNight()
  const first = segments[0]!
  const at = first.startTs
  return segments.map((s, i) =>
    i === 0 ? { ...s, spo2Samples: [...(s.spo2Samples ?? []), { at, spo2: PARSE_ERROR }] } : s,
  )
}

function withoutSamples(segments: TelemetrySegment[]): TelemetrySegment[] {
  return segments.map((s) => ({ ...s, spo2Samples: undefined }))
}

function withPersisted(
  segments: TelemetrySegment[],
  quality: 'A' | 'B' | 'C' | 'D',
): TelemetrySegment[] {
  return segments.map((s) => ({
    ...s,
    persistedQuality: quality,
    persistedQualityReasons: quality === 'D' ? [{ code: 'PARSE_ERROR', detail: '原始血氧样本解析失败' }] : [],
  }))
}

describe('样本级解析失败的 DQ 结论', () => {
  it('现场解析时按既有规则降 D', () => {
    expect(assessQuality(sampleParseErrorNight()).quality).toBe('D')
  })

  it('未加载原始样本且无落库 DQ 时会误升为 A（P1 复现）', () => {
    expect(assessQuality(withoutSamples(sampleParseErrorNight())).quality).toBe('A')
  })

  it('未加载原始样本时沿用落库 D，并给出可追溯原因', () => {
    const assessment = assessQuality(withPersisted(withoutSamples(sampleParseErrorNight()), 'D'))
    expect(assessment.quality).toBe('D')
    expect(assessment.reasons.some((r) => r.code === 'PERSISTED_QUALITY')).toBe(true)
    const persisted = assessment.reasons.find((r) => r.code === 'PERSISTED_QUALITY')
    expect(persisted?.severity).toBe('D')
    expect(persisted?.detail).toContain('PARSE_ERROR')
  })

  it('落库 C 同样沿用，且不会把现场算出的 D 抬高', () => {
    expect(assessQuality(withPersisted(withoutSamples(cleanNight()), 'C')).quality).toBe('C')

    // 现场仍能解析出 D 时，落库 A 不能把它升回 A
    const stillD = assessQuality(withPersisted(sampleParseErrorNight(), 'A'))
    expect(stillD.quality).toBe('D')
  })

  it('落库 B 也沿用（不只 C/D），现场 A 不被抬高', () => {
    const assessment = assessQuality(withPersisted(withoutSamples(cleanNight()), 'B'))
    expect(assessment.quality).toBe('B')
    const persisted = assessment.reasons.find((r) => r.code === 'PERSISTED_QUALITY')
    expect(persisted?.severity).toBe('B')
  })

  it('落库 B 不阻挡现场降级：现场算得出 D 时仍为 D', () => {
    expect(assessQuality(withPersisted(sampleParseErrorNight(), 'B')).quality).toBe('D')
  })

  it('落库 A 不产生 PERSISTED_QUALITY，不代表可以升档', () => {
    const clean = assessQuality(withPersisted(withoutSamples(cleanNight()), 'A'))
    expect(clean.reasons.some((r) => r.code === 'PERSISTED_QUALITY')).toBe(false)

    const dirty = assessQuality(withPersisted(sampleParseErrorNight(), 'A'))
    expect(dirty.quality).toBe('D')
  })
})

describe('sampleNights 不因读取收敛而虚高（AC-23 口径）', () => {
  it('落库 D 的夜不进入样本晚数', () => {
    const metrics = computeNightMetrics(
      NIGHT,
      withPersisted(withoutSamples(sampleParseErrorNight()), 'D'),
    )
    expect(metrics.quality).toBe('D')
    expect(metrics.spo2LowMinutes).toBeNull()
    expect(sampleNightsOf([metrics])).toBe(0)
  })

  it('落库 A 的干净夜仍按 A 计数', () => {
    const a = computeNightMetrics(NIGHT, withPersisted(withoutSamples(cleanNight()), 'A'))
    expect(a.quality).toBe('A')
    expect(sampleNightsOf([a])).toBe(1)
  })

  it('落库 B 的夜仍计入样本晚数，不因读取收敛被抬回 A', () => {
    const b = computeNightMetrics(NIGHT, withPersisted(withoutSamples(cleanNight()), 'B'))
    expect(b.quality).toBe('B')
    expect(sampleNightsOf([b])).toBe(1)
  })

  it('同一组夜：混入落库 D 后样本晚数只减不增', () => {
    const clean = withPersisted(withoutSamples(cleanNight()), 'A')
    const dirty = withPersisted(withoutSamples(sampleParseErrorNight()), 'D')
    const before = sampleNightsOf([computeNightMetrics(NIGHT, clean)])
    const after = sampleNightsOf([
      computeNightMetrics(NIGHT, clean),
      computeNightMetrics('2026-03-13', dirty.map((s) => ({ ...s, nightDate: '2026-03-13' }))),
    ])
    expect(before).toBe(1)
    expect(after).toBe(1)
  })
})
