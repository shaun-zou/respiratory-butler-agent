/**
 * BE-03 · 周报对比基线服务（M2-2；FR-RPT-05 / S2）。
 *
 * 锁定：
 * - 自身历史对比沿用 M1 既有 14 晚口径：windowNights / 基线 / 回退标注与 buildMetricDetail 完全同源；
 * - 不足 14 晚仍回退绝对标准并标注「还需 N 晚」，行为不变；
 * - 缺失一律 null，不写 0、不推测；
 * - 人群对比只在 monthly / user_ask 出现；样本 <100 或来源/样本量不可标注时只给自身历史；
 * - 全部文案不含因果措辞与诊断化分档词。
 */

import { describe, expect, it } from 'vitest'
import type { NightMetrics } from '@/lib/rules/metrics'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'
import { WEEKLY_MIN_SAMPLE_NIGHTS } from '@/lib/scenarios/aa5-weekly'
import { buildMetricDetail, METRIC_KEYS } from '@/lib/reports/metric-detail'
import {
  COMPARISON_INPUT_SURFACES,
  POPULATION_MIN_SAMPLE,
  buildWeeklyComparison,
  parseComparisonSurface,
  populationAllowedOn,
  type PopulationSnapshot,
} from '@/lib/reports/comparison'
import { hasCausalTerm } from '@/lib/rules/attribution'
import { Tracker, TrackingError } from '@/lib/tracking/tracker'
import { buildComparisonEvents } from '@/lib/tracking/report-comparison-events'
import type { CommonProps } from '@/lib/tracking/events'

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

function nights2026March(count: number, over: (i: number) => Partial<NightMetrics> = () => ({})): NightMetrics[] {
  return Array.from({ length: count }, (_, i) =>
    night(`2026-03-${String(i + 1).padStart(2, '0')}`, over(i)),
  )
}

const FOURTEEN = nights2026March(14)

function common(over: Partial<CommonProps> = {}): CommonProps {
  return {
    user_id: 'u-seed-1',
    cohort: 'PB-2',
    session_id: 's-unspecified',
    app_version: '0.2.0',
    os: 'web',
    device_model: 'SIM-100',
    ts_client: 1,
    ts_server: 2,
    ...over,
  }
}

const POPULATION_100: PopulationSnapshot = {
  source: '平台内同年龄段匿名分位',
  sampleSize: POPULATION_MIN_SAMPLE,
  ageBand: '40–49 岁',
  percentiles: {
    usage: { p25: 280, p50: 330, p75: 400 },
    ahi: { p25: 2, p50: 4, p75: 8 },
    leak: { p25: 8, p50: 12, p75: 20 },
  },
}

describe('M2-2 BE-03 · 自身历史对比沿用 M1 14 晚口径', () => {
  it('窗口固定 14 晚，基线与 /api/reports/metric 同源', () => {
    const payload = buildWeeklyComparison({ nights: FOURTEEN })
    expect(payload.windowNights).toBe(DEFAULT_WINDOW_NIGHTS)
    expect(DEFAULT_WINDOW_NIGHTS).toBe(14)
    expect(payload.window).toEqual({ from: '2026-03-01', to: '2026-03-14' })
    expect(payload.sampleNights).toBe(14)
    expect(payload.self.map((s) => s.metric)).toEqual([...METRIC_KEYS])

    for (const item of payload.self) {
      const detail = buildMetricDetail({ metric: item.metric, nights: FOURTEEN })
      expect(item.baseline).toEqual({
        p50: detail.baseline.p50,
        p90: detail.baseline.p90,
        source: detail.baseline.source,
        sourceLabel: detail.baseline.sourceLabel,
        windowNights: detail.baseline.windowNights,
        nightsNeeded: detail.baseline.nightsNeeded,
        isAbsoluteFallback: detail.baseline.isAbsoluteFallback,
      })
      expect(item.trend).toEqual(detail.trend)
      expect(item.sampleNights).toBe(detail.sampleNights)
      expect(item.baseline.isAbsoluteFallback).toBe(false)
      expect(item.baseline.nightsNeeded).toBe(0)
      expect(item.note).toBeNull()
    }
  })

  it('不足 14 晚：仍回退绝对标准并标注「还需 N 晚」，不冒充个人基线', () => {
    const five = nights2026March(5)
    const payload = buildWeeklyComparison({ nights: five })

    for (const item of payload.self) {
      expect(item.baseline.isAbsoluteFallback).toBe(true)
      expect(item.baseline.source).toBe('absolute')
      expect(item.baseline.windowNights).toBe(5)
      expect(item.baseline.nightsNeeded).toBe(DEFAULT_WINDOW_NIGHTS - 5)
      expect(item.note).toContain('个人基线未建立')
      expect(item.note).toContain(`还差 ${DEFAULT_WINDOW_NIGHTS - 5} 晚`)
      // 与 M1 指标详情同源：绝对标准值不另立一套
      const detail = buildMetricDetail({ metric: item.metric, nights: five })
      expect(item.baseline.p50).toBe(detail.baseline.p50)
    }
    expect(
      payload.self.find((s) => s.metric === 'usage')?.baseline.p50,
    ).toBe(DEFAULT_THRESHOLDS.adherenceMinMinutes)
    expect(payload.self.find((s) => s.metric === 'ahi')?.baseline.p50).toBe(
      DEFAULT_THRESHOLDS.highAhiAbsolute,
    )
    expect(payload.self.find((s) => s.metric === 'leak')?.baseline.p50).toBe(
      DEFAULT_THRESHOLDS.leakP95Watch,
    )
  })

  it('缺失一律 null：不写 0、不推测，且只陈述不出结论', () => {
    const noAhi = nights2026March(14, () => ({ ahi: null }))
    const payload = buildWeeklyComparison({ nights: noAhi })
    const ahi = payload.self.find((s) => s.metric === 'ahi')!

    expect(ahi.windowAverage).toBeNull()
    expect(ahi.windowAverageText).toBeNull()
    expect(ahi.sampleNights).toBe(0)
    expect(ahi.baselineDeviation).toBeNull()
    expect(ahi.text).toBe('本周没有可用的AHI数据，不参与对比。')
    expect(ahi.note).toBe('缺失不补 0，也不做推测。')
  })

  it('变化方向与幅度：沿用 M1 前后半段口径（<4 晚为 insufficient）', () => {
    // 前 7 晚 240 分钟、后 7 晚 360 分钟
    const rising = nights2026March(14, (i) => ({ usageMinutes: i < 7 ? 240 : 360 }))
    const usage = buildWeeklyComparison({ nights: rising }).self.find((s) => s.metric === 'usage')!
    expect(usage.trend.direction).toBe('up')
    expect(usage.trend.text).toContain('多')
    expect(usage.windowAverage).toBe(300)
    expect(usage.windowAverageText).toBe('5 小时')

    const three = nights2026March(3)
    const shortUsage = buildWeeklyComparison({ nights: three }).self.find((s) => s.metric === 'usage')!
    expect(shortUsage.trend.direction).toBe('insufficient')
    expect(shortUsage.trend.text).toContain(`样本不足 ${WEEKLY_MIN_SAMPLE_NIGHTS} 晚`)
  })

  it('与基线差值只给数值，不做定级', () => {
    // 13 晚 240 分钟 + 最后 1 晚 480 分钟：均值 257、基线中位 240
    const skewed = nights2026March(14, (i) => ({ usageMinutes: i === 13 ? 480 : 240 }))
    const usage = buildWeeklyComparison({ nights: skewed }).self.find((s) => s.metric === 'usage')!
    expect(usage.windowAverage).toBe(257)
    expect(usage.baseline.p50).toBe(240)
    expect(usage.baselineDeviation).toEqual({ absolute: 17, percent: 7.1 })
  })
})

describe('M2-2 BE-03 · 人群对照门槛与降级（FR-RPT-05 第 2)~3) 条）', () => {
  it('周报/晨间默认不出现人群对比，即使数据完整', () => {
    for (const surface of ['weekly', 'morning'] as const) {
      const payload = buildWeeklyComparison({ nights: FOURTEEN, surface, population: POPULATION_100 })
      expect(payload.population.status).toBe('not_requested')
      expect(payload.population.available).toBe(false)
      expect(payload.population.source).toBeNull()
      expect(payload.population.sampleSize).toBeNull()
      expect(payload.population.note).toContain('只在月报或你主动询问时出现')
      for (const item of payload.population.items) {
        expect(item.currentValue).toBeNull()
        expect(item.p25).toBeNull()
        expect(item.p50).toBeNull()
        expect(item.p75).toBeNull()
        expect(item.band).toBeNull()
        expect(item.text).toBeNull()
      }
    }
  })

  it('样本 <100：不展示人群对照，降级自身历史', () => {
    const payload = buildWeeklyComparison({
      nights: FOURTEEN,
      surface: 'user_ask',
      population: { ...POPULATION_100, sampleSize: POPULATION_MIN_SAMPLE - 1 },
    })
    expect(payload.population.status).toBe('sample_below_threshold')
    expect(payload.population.available).toBe(false)
    expect(payload.population.note).toContain(`人群样本不足 ${POPULATION_MIN_SAMPLE}`)
    expect(payload.population.items.every((i) => i.p50 === null && i.band === null)).toBe(true)
    // 自身历史仍在，降级不丢主对比
    expect(payload.self).toHaveLength(3)
    expect(payload.self.every((s) => s.windowAverage !== null)).toBe(true)
  })

  it('样本 =100 且来源可标注：给分位区间并标注来源/样本/仅供参照', () => {
    // AHI 固定 4.1 → 落在 P25–P50 或 P50–P75 由分位决定
    const payload = buildWeeklyComparison({
      nights: FOURTEEN,
      surface: 'user_ask',
      population: POPULATION_100,
    })
    const population = payload.population
    expect(population.status).toBe('available')
    expect(population.available).toBe(true)
    expect(population.source).toBe('平台内同年龄段匿名分位')
    expect(population.sampleSize).toBe(POPULATION_MIN_SAMPLE)
    expect(population.ageBand).toBe('40–49 岁')
    expect(population.note).toContain('人群数据来自平台内同年龄段匿名分位')
    expect(population.note).toContain(`样本 ${POPULATION_MIN_SAMPLE}`)
    expect(population.note).toContain('仅供参照')

    const ahi = population.items.find((i) => i.metric === 'ahi')!
    expect(ahi.currentValue).toBe(4.1)
    expect(ahi.p25).toBe(2)
    expect(ahi.p50).toBe(4)
    expect(ahi.p75).toBe(8)
    expect(ahi.band).toBe('p50_p75')
    expect(ahi.text).toContain('P50–P75')
    expect(ahi.text).toContain('仅供参照')
  })

  it('来源或样本量不可标注：只做自身对比并说明「暂无可靠人群参照」', () => {
    const cases: Array<PopulationSnapshot | null> = [
      null,
      { ...POPULATION_100, source: null },
      { ...POPULATION_100, source: '   ' },
      { ...POPULATION_100, sampleSize: null },
    ]
    for (const population of cases) {
      const payload = buildWeeklyComparison({ nights: FOURTEEN, surface: 'user_ask', population })
      expect(payload.population.status).toBe('source_unavailable')
      expect(payload.population.available).toBe(false)
      expect(payload.population.note).toBe('暂无可靠人群参照，只做自身历史对比。')
      expect(payload.population.items.every((i) => i.currentValue === null && i.text === null)).toBe(true)
    }
  })

  it('月报 30 天口径未落地：monthly 不进入服务，只有 user_ask 放开人群对比', () => {
    // monthly 仍可被解析（供路由给出可判别的 400），但不属于对比服务的入参 surface
    expect(parseComparisonSurface('monthly')).toBe('monthly')
    expect(COMPARISON_INPUT_SURFACES as readonly string[]).not.toContain('monthly')
    expect(populationAllowedOn('monthly' as never)).toBe(false)

    const payload = buildWeeklyComparison({ nights: FOURTEEN, surface: 'user_ask', population: POPULATION_100 })
    expect(payload.reportType).toBe('weekly')
    // BE-06：reportType 只表示数据本体，surface 只表示出现位置
    expect(payload.reportTypeScope).toBe('underlying_report')
    expect(payload.surfaceRole).toBe('placement')
    expect(payload.reportTypeNote).toContain('不表示对比出现位置')
    expect(payload.population.status).toBe('available')
  })

  it('surface 解析：缺省 weekly、非法值拒绝', () => {
    expect(parseComparisonSurface(null)).toBe('weekly')
    expect(parseComparisonSurface('  ')).toBe('weekly')
    expect(parseComparisonSurface('user_ask')).toBe('user_ask')
    expect(parseComparisonSurface('monthly')).toBe('monthly')
    expect(parseComparisonSurface('dashboard')).toBeNull()
    expect(populationAllowedOn('weekly')).toBe(false)
    expect(populationAllowedOn('morning')).toBe(false)
    expect(populationAllowedOn('user_ask')).toBe(true)
  })
})

describe('M2-2 BE-03 · 文案合规（只做趋势与对比呈现）', () => {
  it('全部文案无因果措辞、无诊断化分档词', () => {
    const payload = buildWeeklyComparison({
      nights: nights2026March(14, (i) => ({ usageMinutes: i < 7 ? 240 : 360 })),
      surface: 'user_ask',
      population: POPULATION_100,
    })
    const texts = [
      payload.caliber.note,
      payload.population.note,
      ...payload.self.flatMap((s) => [s.text, s.note ?? '', s.trend.text]),
      ...payload.population.items.map((i) => i.text ?? ''),
    ].filter((t) => t !== '')

    for (const text of texts) {
      expect(hasCausalTerm(text)).toBe(false)
      expect(text).not.toMatch(/正常|异常|严重|轻度|确诊|治愈/)
    }
  })
})

describe('M2-2 BE-03 · AC-19 埋点属性（用户主动追问人群对比）', () => {
  it('周报自动生成不重复上报报告事件（归 BE-01）', () => {
    const payload = buildWeeklyComparison({ nights: FOURTEEN })
    expect(buildComparisonEvents({ common: common(), payload })).toEqual([])
  })

  it('用户主动追问：属性齐全、后续动作显式 unknown、可被 Tracker 校验通过', () => {
    const payload = buildWeeklyComparison({ nights: FOURTEEN, surface: 'user_ask' })
    const events = buildComparisonEvents({ common: common(), payload })
    expect(events).toHaveLength(1)
    const event = events[0]!
    expect(event.name).toBe('rpt_insight_followup')
    expect(event.props).toMatchObject({
      followup_type: 'population_compare',
      // BE-06 收口：由 null 改为显式 unknown（尚未观测到后续动作）；动作发生/轮次结束再回填
      followup_action: 'unknown',
      // BE-06 幂等键：同一轮重复请求只落一条事件
      followup_id: expect.stringMatching(/^fu-[0-9a-f]{8}$/),
      report_type: 'weekly',
      surface: 'user_ask',
      population_status: 'source_unavailable',
      population_sample_size: null,
      population_source: null,
      window_nights: 14,
      sample_nights: 14,
      // 对比窗口跨多夜，无单一质量等级，固定 null
      quality: null,
    })
    expect(Object.keys(event.props)).not.toContain('content')
    expect(JSON.stringify(event.props)).not.toMatch(/症状|对话原文/)

    // 事件名已在 PRD 事件字典中登记，Tracker 二次校验不抛错
    const tracker = new Tracker()
    expect(() => tracker.track(event.name, event.common, event.props)).not.toThrow()
  })

  it('必填属性缺失可在运行时拦截：缺 followup_action / followup_type 直接抛错', () => {
    const tracker = new Tracker()
    const commonProps = common()
    expect(() => tracker.track('rpt_insight_followup', commonProps, { followup_type: 'population_compare' })).toThrow(
      TrackingError,
    )
    expect(() => tracker.track('rpt_insight_followup', commonProps, { followup_action: null })).toThrow(TrackingError)
    expect(() =>
      tracker.track('rpt_insight_followup', commonProps, { followup_type: 'population_compare', followup_action: null }),
    ).not.toThrow()
  })
})
