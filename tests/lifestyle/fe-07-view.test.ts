/**
 * M2-3 FE-07 生活方式页面视图函数（PG-16）。
 *
 * 只测纯映射：因素选择 → BE-07 入参、季度末、缺失口径、断签/难度/提示标签。
 * 不测试服务端判定（BE-07 已覆盖），也不改契约。
 */

import { describe, expect, it } from 'vitest'
import {
  CAUSAL_LABEL,
  FACTOR_CHOICES,
  NO_DATA,
  atDisplayLabel,
  attributionCausalLabel,
  choicesFromRows,
  dateRangeLabel,
  factorPayload,
  latestAttributions,
  minutesLabel,
  percentLabel,
  quarterEndDate,
  restoreRevisions,
  smallerAbilityLevel,
  todayKey,
  tipReasonLabel,
  weekRangeLabel,
  weightKgLabel,
  weightSeriesDesc,
  type AttributionView,
  type FactorRowView,
  type WeightSeriesView,
} from '@/lib/lifestyle/view'

describe('FE-07 · 因素选择 → BE-07 入参', () => {
  it('自述有 3 晚以上：present + 3 晚 + self_report，不冒充设备数据', () => {
    expect(factorPayload('weight', 'sufficient', '2026-12-21')).toEqual({
      factor: 'weight',
      signal: 'present',
      evidenceNights: 3,
      actionable: true,
      source: 'self_report',
    })
  })

  it('记录不足 / 设备无法记录 / 本季度拒绝分别落到既有字段', () => {
    expect(factorPayload('position', 'insufficient', '2026-12-21')).toEqual({
      factor: 'position',
      signal: 'insufficient',
      evidenceNights: null,
      actionable: true,
      source: 'self_report',
    })
    expect(factorPayload('position', 'unsupported', '2026-12-21')).toEqual({
      factor: 'position',
      signal: 'unsupported',
      evidenceNights: null,
      actionable: false,
      source: 'device',
    })
    const excluded = factorPayload('alcohol_sedative', 'excluded', '2026-11-05')
    expect(excluded).toMatchObject({
      factor: 'alcohol_sedative',
      excluded: true,
      excludedUntil: '2026-12-31',
      excludedReason: '用户选择本季度先不主动提这个因素',
    })
  })

  it('本周不考虑不提交该因素', () => {
    expect(factorPayload('weight', 'ignore', '2026-12-21')).toBeNull()
  })

  it('季度末按本地日计算：12 月、2 月、5 月', () => {
    expect(quarterEndDate('2026-12-21')).toBe('2026-12-31')
    expect(quarterEndDate('2026-02-10')).toBe('2026-03-31')
    expect(quarterEndDate('2024-02-10')).toBe('2024-03-31')
    expect(quarterEndDate('2026-05-01')).toBe('2026-06-30')
  })

  it('已有记录回填控件：主攻有 3 晚 → sufficient，拒绝 → excluded', () => {
    const rows: FactorRowView[] = [
      {
        factor: 'weight',
        role: 'primary',
        signal: 'present',
        evidenceNights: 3,
        actionable: true,
        rank: null,
        selectionReason: null,
        source: 'self_report',
        doctorPriority: false,
        excludedUntil: null,
        excludedReason: null,
      },
      {
        factor: 'alcohol_sedative',
        role: 'excluded',
        signal: null,
        evidenceNights: null,
        actionable: null,
        rank: null,
        selectionReason: null,
        source: null,
        doctorPriority: false,
        excludedUntil: '2026-12-31',
        excludedReason: '用户选择本季度先不主动提这个因素',
      },
      {
        factor: 'position',
        role: 'observation',
        signal: 'insufficient',
        evidenceNights: null,
        actionable: true,
        rank: null,
        selectionReason: null,
        source: 'self_report',
        doctorPriority: false,
        excludedUntil: null,
        excludedReason: null,
      },
    ]
    expect(choicesFromRows(rows)).toEqual({
      weight: 'sufficient',
      alcohol_sedative: 'excluded',
      position: 'insufficient',
    })
  })
})

describe('FE-07 · 缺失与文案口径', () => {
  it('null 一律「暂无数据」，不写 0', () => {
    expect(percentLabel(null)).toBe(NO_DATA)
    expect(minutesLabel(null)).toBe(NO_DATA)
    expect(percentLabel(0)).toBe('0%')
  })

  it('归因固定非因果标注；样本不足不得写「观察到变化」', () => {
    expect(CAUSAL_LABEL).toBe('观察到变化，不构成因果结论。')
    expect(attributionCausalLabel('observed')).toBe('观察到变化，不构成因果结论。')
    expect(attributionCausalLabel('not_observed')).toBe('未观察到变化，不构成因果结论。')
    expect(attributionCausalLabel('insufficient_sample')).toBe('样本不足，只展示趋势；不构成因果结论。')
    expect(attributionCausalLabel('insufficient_sample')).not.toContain('观察到变化')
    expect(attributionCausalLabel('cannot_attribute')).toBe('本期不做因果结论。')
  })

  it('周区间按周一至周日；非法日期不崩', () => {
    expect(weekRangeLabel('2026-12-21')).toBe('12月21日–12月27日')
    expect(weekRangeLabel('2026-12-28')).toBe('12月28日–1月3日')
  })

  it('归因日期区间同一天只写一个日期；证据模式时间去掉秒与 T', () => {
    expect(dateRangeLabel('2026-12-21', '2026-12-21')).toBe('12月21日')
    expect(dateRangeLabel('2026-12-21', '2026-12-27')).toBe('12月21日–12月27日')
    expect(atDisplayLabel('2026-12-21T19:30:00+08:00')).toBe('2026-12-21 19:30 (+08:00)')
    expect(atDisplayLabel('bad')).toBe('bad')
  })

  it('证据模式日期与当前周：非法 at 回退当天，不编造', () => {
    expect(todayKey('2026-12-21T19:30:00+08:00')).toBe('2026-12-21')
    expect(todayKey('not-a-date')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('更小难度最低到 1 级，不读完成率', () => {
    expect(smallerAbilityLevel(null)).toBe(1)
    expect(smallerAbilityLevel(1)).toBe(1)
    expect(smallerAbilityLevel(3)).toBe(2)
  })

  it('断签选项文案不指责、不出现完成率对比词', () => {
    for (const option of FACTOR_CHOICES) {
      expect(option.label).not.toContain('失败')
      expect(option.label).not.toContain('中断')
    }
    for (const key of ['lifestyle_daily_cap', 'quiet_hours', 'budget', 'plan_ended', 'no_due_task']) {
      expect(tipReasonLabel(key)).not.toBe(NO_DATA)
      expect(tipReasonLabel(key)).not.toContain('失败')
    }
    expect(tipReasonLabel(null)).toBe(NO_DATA)
  })

  it('归因列表最近记录优先，最多 5 条', () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      id: index + 1,
      periodStart: `2026-12-${String(index + 10).padStart(2, '0')}`,
    })) as AttributionView[]
    expect(latestAttributions(rows).map((row) => row.id)).toEqual([7, 6, 5, 4, 3])
  })
})

describe('FE-07 · 体重与版本恢复（FR-LIFE-09/12）', () => {
  it('体重缺失不写 0，真实值保留一位小数', () => {
    expect(weightKgLabel(null)).toBe(NO_DATA)
    expect(weightKgLabel(72.44)).toBe('72.4 kg')
    expect(weightKgLabel(0)).toBe('0.0 kg')
  })

  it('体重序列按测量日倒序，同日保留接口顺序', () => {
    const rows = [
      { id: 1, measuredDate: '2026-12-19', weightKg: 72, source: 'manual', createdAt: '' },
      { id: 2, measuredDate: '2026-12-21', weightKg: null, source: 'wearable', createdAt: '' },
      { id: 3, measuredDate: '2026-12-20', weightKg: 71.8, source: 'manual', createdAt: '' },
    ] as WeightSeriesView[]
    expect(weightSeriesDesc(rows).map((row) => row.id)).toEqual([2, 3, 1])
  })

  it('可恢复版本只保留小于当前 revision 的历史版本', () => {
    expect(restoreRevisions([1, 2, 3], 3)).toEqual([1, 2])
    expect(restoreRevisions([2, 2, 1, 4], 3)).toEqual([1, 2])
    expect(restoreRevisions([3], 3)).toEqual([])
  })
})
