import { describe, expect, it } from 'vitest'
import { buildMorningSummary } from '@/lib/scenarios/aa4-morning'
import { buildMorningReportPayload } from '@/lib/reports/morning'
import { PARTIAL_NOTE, buildMorningView } from '@/lib/reports/morning-view'
import type { NightMetrics } from '@/lib/rules/metrics'

const NIGHT_DATE = '2026-03-31'

function night(over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: NIGHT_DATE,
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

function view(over: Partial<NightMetrics> = {}, sampleNights = 1) {
  const summary = buildMorningSummary({ nightDate: NIGHT_DATE, metrics: night(over), sampleNights })
  return buildMorningView(buildMorningReportPayload(summary, '07:10', sampleNights))
}

describe('PG-02 · 晨间摘要详情（FR-RPT-01/07/11，AC-09）', () => {
  it('A 级正常出结论、建议与 3 个核心指标', () => {
    const v = view()
    expect(v.kind).toBe('ready')
    expect(v.metrics.map((m) => m.label)).toEqual(['使用时长', 'AHI', '漏气'])
    expect(v.metrics.every((m) => m.available)).toBe(true)
    expect(v.conclusion).toContain('良好')
    expect(v.advice).toBeTruthy()
    expect(v.sampleNote).toBeNull()
  })

  it('B 级标注样本晚数（PG-02 状态补充）', () => {
    const v = view({ quality: 'B' }, 6)
    expect(v.kind).toBe('ready')
    expect(v.sampleNote).toBe('基于 6 晚样本')
  })

  it('C 级不出结论，只给核对指引与准确保守的缺失表示', () => {
    const v = view({ quality: 'C' })
    expect(v.kind).toBe('empty')
    expect(v.conclusion).toBeNull()
    expect(v.sampleNote).toBeNull()
    expect(v.metrics.every((m) => m.value === '无有效数据')).toBe(true)
    expect(v.advice).toBeTruthy()
    expect(v.advice).not.toMatch(/\d/)
  })

  it('D 级显示「未上报」，不给 0 也不给结论', () => {
    const v = view({ quality: 'D' })
    expect(v.kind).toBe('empty')
    expect(v.conclusion).toBeNull()
    expect(v.metrics.every((m) => m.value === '未上报')).toBe(true)
  })

  it('部分数据版说明文案为固定常量，避免各页自造措辞', () => {
    expect(PARTIAL_NOTE).toContain('不出结论')
  })

  it('一键追问接对话入口，未使用分支给说明入口', () => {
    const ready = view()
    expect(ready.followUps.length).toBeGreaterThan(0)
    expect(ready.followUps[0]!.href.startsWith('/chat?q=')).toBe(true)

    const unused = buildMorningView(
      buildMorningReportPayload(
        buildMorningSummary({ nightDate: NIGHT_DATE, metrics: null, hasSegments: false }),
        null,
        0,
      ),
    )
    expect(unused.kind).toBe('empty')
    expect(unused.action?.href.startsWith('/chat?q=')).toBe(true)
    expect(unused.ruleVersion).toBeTruthy()
  })
})
