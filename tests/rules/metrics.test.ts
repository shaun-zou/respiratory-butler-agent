import { describe, expect, it } from 'vitest'
import {
  INTERRUPTION_GAP_MINUTES,
  computeCompliance,
  computeNightMetrics,
  formatUsage,
  weightedMean,
  weightedPercentile,
} from '@/lib/rules/metrics'
import { simulateNap, simulateNight } from '@/lib/telemetry/simulator'
import { UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

const NIGHT = '2026-03-10'
const DEVICE = 'SIM-001'

function night(kind: Parameters<typeof simulateNight>[0]['kind'] = 'normal'): TelemetrySegment[] {
  return simulateNight({ kind, nightDate: NIGHT, deviceSn: DEVICE, seed: 42 })
}

describe('加权统计', () => {
  it('weightedMean 按权重', () => {
    expect(
      weightedMean([
        { value: 10, weight: 1 },
        { value: 20, weight: 3 },
      ]),
    ).toBe(17.5)
  })

  it('weightedMean 全零权重返回 null', () => {
    expect(weightedMean([{ value: 10, weight: 0 }])).toBeNull()
    expect(weightedMean([])).toBeNull()
  })

  it('weightedPercentile 取分位点', () => {
    const items = [
      { value: 10, weight: 1 },
      { value: 20, weight: 1 },
      { value: 30, weight: 1 },
      { value: 40, weight: 1 },
    ]
    expect(weightedPercentile(items, 0.5)).toBe(20)
    expect(weightedPercentile(items, 0.95)).toBe(40)
  })

  it('weightedPercentile 空集返回 null', () => {
    expect(weightedPercentile([], 0.5)).toBeNull()
  })
})

describe('computeNightMetrics · 正常夜', () => {
  const m = computeNightMetrics(NIGHT, night('normal'))

  it('使用时长为各段之和', () => {
    const expected = night('normal').reduce((a, s) => a + (s.usageMinutes as number), 0)
    expect(m.usageMinutes).toBe(expected)
    expect(m.segmentCount).toBe(3)
  })

  it('达标判定按 ≥4 小时', () => {
    expect(m.adherenceOk).toBe(m.usageMinutes >= DEFAULT_THRESHOLDS.adherenceMinMinutes)
  })

  it('AHI 为时长加权均值', () => {
    const segs = night('normal')
    const manual =
      segs.reduce((a, s) => a + (s.eventIndex as number) * (s.usageMinutes as number), 0) /
      segs.reduce((a, s) => a + (s.usageMinutes as number), 0)
    expect(m.ahi).toBe(Math.round(manual * 10) / 10)
  })

  it('漏气 P95 不小于中位数', () => {
    expect(m.leakP95!).toBeGreaterThanOrEqual(m.leakMedian!)
  })

  it('压力 P95 不小于均值', () => {
    expect(m.pressureP95!).toBeGreaterThanOrEqual(m.pressureAvg!)
  })

  it('质量为 A', () => {
    expect(m.quality).toBe('A')
  })

  it('正常夜无中断', () => {
    expect(m.interruptions).toBe(0)
  })

  it('样本小时数 = 使用分钟 / 60', () => {
    expect(m.sampleHours).toBeCloseTo(m.usageMinutes / 60, 2)
  })

  it('同一夜两次重算结果一致', () => {
    expect(computeNightMetrics(NIGHT, night('normal'))).toEqual(m)
  })
})

describe('computeNightMetrics · 断连夜', () => {
  const m = computeNightMetrics(NIGHT, night('disconnect'))

  it('缺段造成空档 ≥5 分钟计为中断', () => {
    expect(m.interruptions).toBe(1)
    expect(m.segmentCount).toBe(2)
  })

  it('中断阈值常量为 5 分钟', () => {
    expect(INTERRUPTION_GAP_MINUTES).toBe(5)
  })
})

describe('computeNightMetrics · 质量不足不出指数', () => {
  it('脏夜（C/D）不出 AHI 与漏气', () => {
    const m = computeNightMetrics(NIGHT, night('dirty'))
    expect(m.quality).toBe('D')
    expect(m.ahi).toBeNull()
    expect(m.leakP95).toBeNull()
    expect(m.pressureAvg).toBeNull()
  })

  it('样本不足夜不出 AHI', () => {
    const m = computeNightMetrics(NIGHT, night('short'))
    expect(m.quality).toBe('C')
    expect(m.ahi).toBeNull()
  })

  it('机型不支持时漏气为 null，但 AHI 仍可算（B 级）', () => {
    const m = computeNightMetrics(NIGHT, night('unsupported'))
    expect(m.quality).toBe('B')
    expect(m.leakP95).toBeNull()
    expect(m.leakMedian).toBeNull()
    expect(m.ahi).not.toBeNull()
  })

  it('不可用字段不当作 0 参与计算', () => {
    const segs = night('normal')
    segs[0] = { ...segs[0]!, eventIndex: UNSUPPORTED }
    const m = computeNightMetrics(NIGHT, segs)
    // 第 1 段不计入加权，而不是按 0 拉低均值
    const others = segs.slice(1)
    const manual =
      others.reduce((a, s) => a + (s.eventIndex as number) * (s.usageMinutes as number), 0) /
      others.reduce((a, s) => a + (s.usageMinutes as number), 0)
    expect(m.ahi).toBe(Math.round(manual * 10) / 10)
  })
})

describe('computeNightMetrics · 补觉与治疗夜隔离', () => {
  it('补觉段不并入治疗夜', () => {
    const segs = [...night('normal'), simulateNap(NIGHT, DEVICE, 99)]
    const withoutNap = computeNightMetrics(NIGHT, night('normal'))
    // 补觉归到 2026-03-11，不影响 03-10 夜
    expect(computeNightMetrics(NIGHT, segs)).toEqual(withoutNap)
  })

  it('补觉夜单独计算（显式纳入）', () => {
    const nap = simulateNap(NIGHT, DEVICE, 99)
    const m = computeNightMetrics(nap.nightDate, [nap], { includeNap: true })
    expect(m.usageMinutes).toBe(65)
    expect(m.adherenceOk).toBe(false)
  })

  it('默认不纳入补觉', () => {
    const nap = simulateNap(NIGHT, DEVICE, 99)
    expect(computeNightMetrics(nap.nightDate, [nap]).segmentCount).toBe(0)
  })
})

describe('computeNightMetrics · 补传标记', () => {
  it('上报时间远晚于结束时间判为补传', () => {
    expect(computeNightMetrics(NIGHT, night('backfill')).isBackfilled).toBe(true)
    expect(computeNightMetrics(NIGHT, night('normal')).isBackfilled).toBe(false)
  })
})

describe('computeNightMetrics · 空数据', () => {
  it('无段时全部为 0 且质量 D', () => {
    const m = computeNightMetrics(NIGHT, [])
    expect(m.usageMinutes).toBe(0)
    expect(m.segmentCount).toBe(0)
    expect(m.quality).toBe('D')
    expect(m.ahi).toBeNull()
    expect(m.adherenceOk).toBe(false)
  })
})

describe('formatUsage', () => {
  it('小时与分钟', () => {
    expect(formatUsage(372)).toBe('6 小时 12 分')
    expect(formatUsage(360)).toBe('6 小时')
    expect(formatUsage(45)).toBe('45 分钟')
    expect(formatUsage(0)).toBe('0 分钟')
  })
})

describe('computeCompliance · 依从性 FD-35', () => {
  it('分母只含有数据晚数（A/B 级）', () => {
    const r = computeCompliance([
      { adherenceOk: true, quality: 'A' },
      { adherenceOk: true, quality: 'A' },
      { adherenceOk: false, quality: 'B' },
      { adherenceOk: false, quality: 'C' },
      { adherenceOk: false, quality: 'D' },
    ])
    expect(r.countedNights).toBe(3)
    expect(r.adherentNights).toBe(2)
    expect(r.ratio).toBeCloseTo(0.667, 3)
  })

  it('达标线 70%', () => {
    expect(computeCompliance([{ adherenceOk: true, quality: 'A' }]).ok).toBe(true)
    expect(
      computeCompliance([
        { adherenceOk: true, quality: 'A' },
        { adherenceOk: false, quality: 'A' },
        { adherenceOk: false, quality: 'A' },
      ]).ok,
    ).toBe(false)
  })

  it('全为 C/D 时不计入且不算达标', () => {
    const r = computeCompliance([{ adherenceOk: true, quality: 'C' }])
    expect(r.countedNights).toBe(0)
    expect(r.ok).toBe(false)
  })

  it('空数组返回 0 且不达标', () => {
    const r = computeCompliance([])
    expect(r.ratio).toBe(0)
    expect(r.ok).toBe(false)
  })
})
