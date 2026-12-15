import { describe, expect, it } from 'vitest'
import type { NightMetrics } from '@/lib/rules/metrics'
import { buildMetricDetail, isMetricKey } from '@/lib/reports/metric-detail'

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 360,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6,
    segmentCount: 5,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

function nights(count: number, over: Partial<NightMetrics> = {}): NightMetrics[] {
  return Array.from({ length: count }, (_, i) => night(`2026-03-${String(i + 1).padStart(2, '0')}`, over))
}

describe('PG-03 · 指标详情（FR-RPT-04/06、FR-MON-13；AC-10/AC-23）', () => {
  it('满 14 晚建立个人基线，趋势标题即结论', () => {
    const view = buildMetricDetail({ metric: 'usage', nights: nights(14) })
    expect(view.baseline.source).toBe('self')
    expect(view.baseline.nightsNeeded).toBe(0)
    expect(view.baseline.isAbsoluteFallback).toBe(false)
    expect(view.current).toBe('6 小时')
    expect(view.trend.text).toContain('使用时长')
    expect(view.sampleNights).toBe(14)
  })

  it('不足 14 晚回退绝对标准并显示还需 N 晚', () => {
    const view = buildMetricDetail({ metric: 'ahi', nights: nights(5) })
    expect(view.baseline.source).toBe('absolute')
    expect(view.baseline.isAbsoluteFallback).toBe(true)
    expect(view.baseline.nightsNeeded).toBe(9)
    expect(view.baseline.sourceLabel).toContain('绝对标准')
  })

  it('C/D 级夜不参与指标与样本，缺失值不填 0', () => {
    const view = buildMetricDetail({
      metric: 'leak',
      nights: [...nights(4), night('2026-03-05', { quality: 'D', leakP95: null })],
    })
    const last = view.points[view.points.length - 1]!
    expect(last.value).toBeNull()
    expect(last.display).toBe('无有效数据')
    expect(view.sampleNights).toBe(4)
    expect(view.current).toBeNull()
  })

  it('术语卡带 kb_id、来源与版本（FR-RPT-04 可复用）', () => {
    const ahi = buildMetricDetail({ metric: 'ahi', nights: nights(3) }).termCard
    expect(ahi?.kbId).toBe('KB-0201')
    expect(ahi?.source.length).toBeGreaterThan(0)
    expect(ahi?.version).toBe('v1')

    const leak = buildMetricDetail({ metric: 'leak', nights: nights(3) }).termCard
    expect(leak?.kbId).toBe('KB-0202')
  })

  it('常见原因只引用可召回条目，未收录时明确说明', () => {
    const leak = buildMetricDetail({ metric: 'leak', nights: nights(3) })
    expect(leak.causes.map((c) => c.kbId)).toContain('KB-0102')
    expect(leak.causesNote).toContain('不是病因判断')

    const ahi = buildMetricDetail({ metric: 'ahi', nights: nights(3) })
    expect(ahi.causes).toHaveLength(0)
    expect(ahi.causesNote).toContain('尚未准入')
  })

  it('样本少于 4 晚不做趋势判断', () => {
    const view = buildMetricDetail({ metric: 'usage', nights: nights(3) })
    expect(view.trend.direction).toBe('insufficient')
    expect(view.trend.text).toContain('样本不足 4 晚')
  })

  it('只接受三类核心指标', () => {
    expect(isMetricKey('usage')).toBe(true)
    expect(isMetricKey('spo2')).toBe(false)
  })
})
