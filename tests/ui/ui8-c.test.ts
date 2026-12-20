/**
 * UI v2 批次 C（晨间主线）回归。
 *
 * 只做确定性静态断言与纯函数断言：不改阈值、不改口径、不改 guard 判定；
 * C：三指标单位与基线对照、依据入口紧跟结论、指标页 7+7 分页。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMorningView } from '@/lib/reports/morning-view'
import {
  METRIC_UNIT_LABEL,
  baselineLabel,
  baselineValueText,
  compactMetricValue,
  compactUsageText,
} from '@/lib/reports/baseline-client'
import type { BaselineView } from '@/lib/reports/metric-detail'
import type { MorningReportPayload } from '@/lib/reports/morning'

function source(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

const HOME = source('page.tsx')
const MORNING = source('reports/morning/page.tsx')
const METRIC = source('reports/metric/page.tsx')

function baseline(over: Partial<BaselineView> = {}): BaselineView {
  return {
    p50: 4,
    p90: 6,
    source: 'self',
    sourceLabel: '个人基线（近 14 晚分位数）',
    windowNights: 14,
    nightsNeeded: 0,
    isAbsoluteFallback: false,
    ...over,
  }
}

function payload(over: Partial<MorningReportPayload> = {}): MorningReportPayload {
  return {
    nightDate: '2026-12-19',
    usage: '7 小时 39 分',
    ahi: '4',
    leakP95: '20 L/min',
    quality: 'A',
    grade: 'GOOD',
    gradeLabel: '良好',
    reasons: [],
    sampleNights: 11,
    window: '12/06–12/19',
    lastUpdate: '07:12',
    ruleVersion: 'RULE-1.2.0',
    branch: 'normal',
    conclusion: '结论：良好',
    advice: '今晚保持现在的佩戴方式就好。',
    followUps: ['AHI 是什么意思'],
    lines: ['', ''],
    metrics: [
      { key: 'usage', label: '使用时长', value: '7 小时 39 分', available: true, field: 'usageMinutes' },
      { key: 'ahi', label: 'AHI', value: '4', available: true, field: 'ahi' },
      { key: 'leak', label: '漏气', value: '20 L/min', available: true, field: 'leakP95' },
    ],
    spo2Link: null,
    trace: {
      fields: ['usageMinutes', 'ahi', 'leakP95'],
      range: { from: '2026-12-06', to: '2026-12-19' },
      sampleNights: 11,
      ruleVersion: 'RULE-1.2.0',
      quality: 'A',
      caliberNote: '设备端口径，可能与医院睡眠监测不同。',
    },
    isPlaceholder: true,
    ...over,
  }
}

describe('批次 C · 三指标单位与基线对照', () => {
  it('单位行固定为「时:分 · 次/小时 · L/min」，三页共用同一份映射', () => {
    expect(METRIC_UNIT_LABEL).toEqual({
      usage: '（时:分）',
      ahi: '（次/小时）',
      leak: '（L/min）',
    })
    for (const page of [HOME, MORNING, METRIC]) {
      expect(page).toContain('METRIC_UNIT_LABEL')
    }
  })

  it('三指标值紧凑化：单位移到下一行，390 宽同一行放得下', () => {
    expect(compactUsageText('7 小时 39 分')).toBe('7:39')
    expect(compactUsageText('4 小时')).toBe('4:00')
    expect(compactUsageText('39 分钟')).toBe('0:39')
    expect(compactMetricValue('usage', '7 小时 39 分')).toBe('7:39')
    expect(compactMetricValue('leak', '20 L/min')).toBe('20')
    expect(compactMetricValue('ahi', '4')).toBe('4')
    // 缺失占位原样返回，不造 0
    expect(compactMetricValue('usage', '无有效数据')).toBe('无有效数据')
    expect(compactMetricValue('leak', '无有效数据')).toBe('无有效数据')
    expect(HOME).toContain('compactMetricValue(')
    expect(MORNING).toContain('compactMetricValue(')
    expect(METRIC).toContain('compactMetricValue(')
  })

  it('个人基线已建立显示「基线 X」；不足 14 晚显示「绝对标准 X」，不冒充个人基线', () => {
    expect(baselineLabel('ahi', baseline({ p50: 4.1 }))).toBe('基线 4.1')
    expect(baselineLabel('leak', baseline({ p50: 24 }))).toBe('基线 24 L/min')
    expect(baselineLabel('usage', baseline({ p50: 390 }))).toBe('基线 6:30')
    expect(
      baselineLabel('ahi', baseline({ p50: 10, source: 'absolute', isAbsoluteFallback: true })),
    ).toBe('绝对标准 10')
    expect(baselineLabel('ahi', undefined)).toBeNull()
  })

  it('基线数值沿用规则引擎返回的 p50，不在页面重算', () => {
    expect(baselineValueText('usage', 240)).toBe('4:00')
    expect(baselineValueText('leak', 24)).toBe('24 L/min')
    expect(baselineValueText('ahi', 10)).toBe('10')
    expect(HOME).toContain('baselineLabel(')
    expect(MORNING).toContain('baselineLabel(')
    expect(METRIC).toContain('detail.baseline.p50')
  })

  it('晨间视图保留指标 key，页面据此拼单位与基线', () => {
    const view = buildMorningView(payload())
    expect(view.metrics.map((m) => m.key)).toEqual(['usage', 'ahi', 'leak'])
  })

  it('指标页当前值下方补单位行与基线对照，数值仍来自接口', () => {
    expect(METRIC).toContain('METRIC_UNIT_LABEL[detail.metric]')
    expect(METRIC).toContain('个体基线 {baselineText(detail.metric, detail.baseline.p50)}')
  })
})

describe('批次 C · 依据入口紧跟结论', () => {
  it('依据链接在结论之后、数据说明之前，并带可引用条数', () => {
    const conclusion = MORNING.indexOf('{view.conclusion && (trace === null || trace.conclusionAllowed) ? (')
    const traceLink = MORNING.indexOf('这条结论的依据')
    const caliber = MORNING.indexOf('数据说明')
    expect(conclusion).toBeGreaterThan(-1)
    expect(traceLink).toBeGreaterThan(conclusion)
    expect(traceLink).toBeLessThan(caliber)
    expect(MORNING).toContain('/reports/trace?scope=morning')
    expect(MORNING).toContain('trace.refs.length')
  })

  it('依据不完整时仍不给结论，但保留查看依据出口', () => {
    expect(MORNING).toMatch(/依据不完整[\s\S]{0,160}\/reports\/trace\?scope=morning/)
  })
})

describe('批次 C · 指标页 14 晚改 7 + 显示更早 7 晚', () => {
  it('默认只渲染最近 7 晚，按钮带 aria-expanded', () => {
    expect(METRIC).toContain('orderedPoints.slice(0, 7)')
    expect(METRIC).toContain('aria-expanded={showEarlier}')
    expect(METRIC).toContain('显示更早 7 晚')
    expect(METRIC).toContain('收起更早 7 晚')
    expect(METRIC).toContain('visiblePoints.map')
  })

  it('展开后补更早 7 晚，不做无限滚动', () => {
    expect(METRIC).not.toContain('IntersectionObserver')
    expect(METRIC).not.toContain('onScroll')
    expect(METRIC).toContain('orderedPoints.length > 7')
  })
})
