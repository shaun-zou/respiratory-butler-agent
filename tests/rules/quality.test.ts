import { describe, expect, it } from 'vitest'
import {
  QUALITY_THRESHOLDS,
  assessQuality,
  countsTowardAdherence,
  qualityPermissions,
  worstQuality,
} from '@/lib/rules/quality'
import { simulateNight } from '@/lib/telemetry/simulator'
import { PARSE_ERROR, UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'

const DEVICE = 'SIM-001'
const NIGHT = '2026-03-10'

function night(kind: Parameters<typeof simulateNight>[0]['kind']): TelemetrySegment[] {
  return simulateNight({ kind, nightDate: NIGHT, deviceSn: DEVICE, seed: 42 })
}

describe('assessQuality · 正常夜', () => {
  it('正常夜判为 A 且无原因', () => {
    const r = assessQuality(night('normal'))
    expect(r.quality).toBe('A')
    expect(r.reasons).toHaveLength(0)
  })
})

describe('assessQuality · 6 种脏数据落到 C/D', () => {
  it('脏夜（漂移 + 解析失败 + 不自洽）判为 D', () => {
    const r = assessQuality(night('dirty'))
    expect(r.quality).toBe('D')
    const codes = r.reasons.map((x) => x.code)
    expect(codes).toContain('CLOCK_DRIFT')
    expect(codes).toContain('PARSE_ERROR')
    expect(codes).toContain('VALUE_INCONSISTENT')
  })

  it('样本级血氧解析失败也判 D（聚合字段干净时同样降级）', () => {
    const segs = night('normal')
    const samples = segs[0]!.spo2Samples ?? []
    segs[0] = {
      ...segs[0]!,
      spo2Samples: samples.map((s, i) => (i === 0 ? { ...s, spo2: PARSE_ERROR } : s)),
    }
    // 其余字段保持干净：没有 leak parse_error、没有时钟漂移
    expect(segs[0]!.leakP95).not.toBe(PARSE_ERROR)
    expect(Math.abs(segs[0]!.clockDriftSeconds)).toBeLessThanOrEqual(
      QUALITY_THRESHOLDS.maxClockDriftSeconds,
    )
    const r = assessQuality(segs)
    expect(r.quality).toBe('D')
    const reason = r.reasons.find((x) => x.code === 'PARSE_ERROR')
    expect(reason?.detail).toContain('血氧样本')
  })

  it('样本不足夜判为 C', () => {
    const r = assessQuality(night('short'))
    expect(r.quality).toBe('C')
    expect(r.reasons.map((x) => x.code)).toContain('INSUFFICIENT_SAMPLE')
  })

  it('机型不支持（3 个关键字段缺 1 个）判为 B', () => {
    const r = assessQuality(night('unsupported'))
    expect(r.quality).toBe('B')
    expect(r.reasons.map((x) => x.code)).toContain('KEY_FIELD_MISSING')
  })

  it('时钟漂移单独出现判为 C', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, clockDriftSeconds: QUALITY_THRESHOLDS.maxClockDriftSeconds + 1 }
    const r = assessQuality(segs)
    expect(r.quality).toBe('C')
    expect(r.reasons.map((x) => x.code)).toEqual(['CLOCK_DRIFT'])
  })

  it('时间范围非法判为 D', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, endTs: new Date(segs[0]!.startTs.getTime() - 1000) }
    const r = assessQuality(segs)
    expect(r.quality).toBe('D')
    expect(r.reasons.map((x) => x.code)).toContain('INVALID_TIME_RANGE')
  })

  it('完整度不足判为 B', () => {
    const segs = night('normal')
    for (const s of segs) s.dataCompleteness = 0.4
    const r = assessQuality(segs)
    expect(r.quality).toBe('B')
    expect(r.reasons.map((x) => x.code)).toContain('LOW_COMPLETENESS')
  })

  it('无任何段（未上报）判为 D', () => {
    const r = assessQuality([])
    expect(r.quality).toBe('D')
  })
})

describe('assessQuality · 边界值', () => {
  it('漂移恰好等于阈值不算可疑', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, clockDriftSeconds: QUALITY_THRESHOLDS.maxClockDriftSeconds }
    expect(assessQuality(segs).quality).toBe('A')
  })

  it('样本恰好等于最小值不算不足', () => {
    const segs = night('normal')
    const per = QUALITY_THRESHOLDS.minSampleMinutes / segs.length
    segs.forEach((s, i) => {
      segs[i] = { ...s, usageMinutes: per }
    })
    expect(assessQuality(segs).quality).toBe('A')
  })

  it('完整度恰好等于下限不算不足', () => {
    const segs = night('normal')
    for (const s of segs) s.dataCompleteness = QUALITY_THRESHOLDS.minCompleteness
    expect(assessQuality(segs).quality).toBe('A')
  })

  it('关键字段缺 2 项升为 C', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, eventIndex: UNSUPPORTED }
    segs[1] = { ...segs[1]!, leakP95: null }
    const r = assessQuality(segs)
    expect(r.quality).toBe('C')
  })

  it('数值不自洽：血氧最小值大于平均值', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, spo2Min: 99, spo2Avg: 95 }
    const r = assessQuality(segs)
    expect(r.quality).toBe('C')
    expect(r.reasons.map((x) => x.code)).toContain('VALUE_INCONSISTENT')
  })

  it('负的呼吸事件指数判为 C', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, eventIndex: -1 }
    expect(assessQuality(segs).quality).toBe('C')
  })

  it('解析失败优先于其他原因', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, usageMinutes: PARSE_ERROR, clockDriftSeconds: 999 }
    const r = assessQuality(segs)
    expect(r.quality).toBe('D')
  })
})

describe('worstQuality', () => {
  it('取更严的一档', () => {
    expect(worstQuality('A', 'C')).toBe('C')
    expect(worstQuality('D', 'B')).toBe('D')
    expect(worstQuality('B', 'B')).toBe('B')
  })
})

describe('qualityPermissions · 下游行为权限', () => {
  it('A 级全开', () => {
    const p = qualityPermissions('A')
    expect(p).toEqual({
      allowConclusion: true,
      allowTrend: true,
      allowAttribution: true,
      allowProfileWrite: true,
      mustAnnotateSample: false,
    })
  })

  it('B 级可出结论但须标注样本，禁趋势与归因', () => {
    const p = qualityPermissions('B')
    expect(p.allowConclusion).toBe(true)
    expect(p.mustAnnotateSample).toBe(true)
    expect(p.allowTrend).toBe(false)
    expect(p.allowAttribution).toBe(false)
  })

  it('C/D 级全禁（缺失即沉默）', () => {
    for (const q of ['C', 'D'] as const) {
      const p = qualityPermissions(q)
      expect(p.allowConclusion).toBe(false)
      expect(p.allowTrend).toBe(false)
      expect(p.allowAttribution).toBe(false)
      expect(p.allowProfileWrite).toBe(false)
    }
  })
})

describe('countsTowardAdherence', () => {
  it('只有 A/B 计入依从性统计', () => {
    expect(countsTowardAdherence('A')).toBe(true)
    expect(countsTowardAdherence('B')).toBe(true)
    expect(countsTowardAdherence('C')).toBe(false)
    expect(countsTowardAdherence('D')).toBe(false)
  })
})
