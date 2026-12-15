import { describe, expect, it } from 'vitest'
import type { NightMetrics } from '@/lib/rules/metrics'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'
import {
  MIN_TREND_POINTS,
  buildAhiChart,
  buildLeakChart,
  buildUsageChart,
  buildWeeklyCharts,
} from '@/lib/reports/chart-spec'

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 300,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 5,
    segmentCount: 5,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

const WEEK = ['2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11'].map(
  (d) => night(d),
)

describe('FR-RPT-06 第 1) 条 · 每图一个主变量，标题即结论', () => {
  it('三张图各只有 1 个主变量', () => {
    const charts = buildWeeklyCharts(WEEK)
    expect(charts.map((c) => c.key)).toEqual(['usage', 'ahi', 'leak'])
    expect(new Set(charts.map((c) => c.metric)).size).toBe(3)
    for (const chart of charts) expect(chart.metric.length).toBeGreaterThan(0)
  })

  it('标题是带方向的结论而不是指标名', () => {
    const usage = buildUsageChart(WEEK)
    expect(usage.title).toContain('平均使用')
    expect(usage.title).toMatch(/比前半段(多|少)|持平|样本不足/)

    const ahi = buildAhiChart(WEEK)
    expect(ahi.title).toContain('AHI 平均')
    expect(ahi.title).toContain('关注参考线')

    const leak = buildLeakChart(WEEK)
    expect(leak.title).toContain('漏气 P95 最高')
    expect(leak.title).toContain('关注参考线')
  })
})

describe('FR-RPT-06 第 2) 条 · 趋势线 + 参考线，颜色非唯一区分', () => {
  it('默认画趋势线并带参考线', () => {
    const usage = buildUsageChart(WEEK)
    expect(usage.mode).toBe('trend')
    expect(usage.reference.value).toBe(DEFAULT_THRESHOLDS.adherenceMinMinutes)
    expect(usage.reference.label).toContain('参考线')
  })

  it('达标与未达标同时有图标与文字，不只靠颜色', () => {
    const usage = buildUsageChart(WEEK)
    const markers = usage.legend.map((l) => `${l.marker}${l.label}`)
    expect(markers).toContain('✓达标')
    expect(markers).toContain('!需关注')
    expect(markers).toContain('—无有效数据')
    const rows = usage.points.map((p) => usage.legend.find((l) => l.status === p.status)?.marker)
    expect(rows).toContain('✓')
  })

  it('数据点少于阈值只显示散点并说明原因', () => {
    const chart = buildUsageChart([night('2026-03-10'), night('2026-03-11')])
    expect(chart.points).toHaveLength(2)
    expect(chart.mode).toBe('scatter')
    expect(chart.note).toContain(`${MIN_TREND_POINTS}`)
    expect(chart.note).toContain('不画趋势线')
  })

  it('参考线上下分别映射达标 / 需关注', () => {
    const chart = buildUsageChart([night('2026-03-05', { usageMinutes: 120 }), night('2026-03-06', { usageMinutes: 300 }), night('2026-03-07', { usageMinutes: 260 })])
    expect(chart.points[0]!.status).toBe('watch')
    expect(chart.points[1]!.status).toBe('ok')
    expect(chart.points.map((p) => p.status)).toContain('watch')
    expect(chart.points.map((p) => p.status)).toContain('ok')
  })
})

describe('FR-RPT-06 第 3) 条 · 单位与口径固定标注', () => {
  it('每张图都有单位与治疗夜口径', () => {
    for (const chart of buildWeeklyCharts(WEEK)) {
      expect(chart.unit.length).toBeGreaterThan(0)
      expect(chart.caliber).toContain('治疗夜')
      expect(chart.caliber).toContain('A/B 级')
      expect(chart.caliber).toContain('单位')
    }
    expect(buildUsageChart(WEEK).unit).toBe('分钟')
    expect(buildAhiChart(WEEK).unit).toBe('次/小时')
    expect(buildLeakChart(WEEK).unit).toBe('L/min')
  })

  it('缺失数据不写 0，标记为无有效数据', () => {
    const chart = buildAhiChart([
      night('2026-03-09', { ahi: null }),
      night('2026-03-10', { ahi: 4.1 }),
      night('2026-03-11', { ahi: 3.2 }),
    ])
    const missing = chart.points.filter((p) => p.status === 'missing')
    expect(missing).toHaveLength(1)
    expect(missing[0]!.value).toBeNull()
    expect(chart.points.every((p) => p.value !== 0)).toBe(true)
  })

  it('C/D 级数据不进入趋势', () => {
    const chart = buildAhiChart([
      night('2026-03-09'),
      night('2026-03-10'),
      night('2026-03-11', { quality: 'C' }),
    ])
    expect(chart.points.map((p) => p.nightDate)).toEqual(['2026-03-09', '2026-03-10'])
    expect(chart.sampleNights).toBe(2)
  })
})
