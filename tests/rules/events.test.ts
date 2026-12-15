import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MIN_DURATION_MINUTES,
  MERGE_THRESHOLD,
  detectEvents,
  escalateAcrossNights,
  type NightEvent,
  type RawSignal,
} from '@/lib/rules/events'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

function sig(
  type: RawSignal['type'],
  nightDate: string,
  startHour: number,
  durationMin: number,
  completeness = 1,
): RawSignal {
  const start = new Date(`${nightDate}T${String(startHour).padStart(2, '0')}:00:00Z`)
  const end = new Date(start.getTime() + durationMin * 60000)
  return { type, nightDate, startTs: start, endTs: end, dataCompleteness: completeness }
}

describe('持续性 · 单次波动不成立事件', () => {
  it('短于门槛的波动被丢弃', () => {
    const out = detectEvents([sig('leak_spike', '2026-03-10', 1, DEFAULT_MIN_DURATION_MINUTES - 1)])
    expect(out).toEqual([])
  })

  it('达到门槛成立', () => {
    const out = detectEvents([sig('leak_spike', '2026-03-10', 1, DEFAULT_MIN_DURATION_MINUTES)])
    expect(out).toHaveLength(1)
  })

  it('自定义门槛', () => {
    const out = detectEvents([sig('leak_spike', '2026-03-10', 1, 5)], { minDurationMinutes: 3 })
    expect(out).toHaveLength(1)
  })
})

describe('时间窗 · 同类 30 分钟内不重复成立', () => {
  it('冷却期内的同类信号被丢弃', () => {
    const a = sig('leak_spike', '2026-03-10', 1, 20)
    const b = sig('leak_spike', '2026-03-10', 1, 20)
    b.startTs = new Date(a.endTs.getTime() + 10 * 60000)
    b.endTs = new Date(b.startTs.getTime() + 20 * 60000)
    expect(detectEvents([a, b])).toHaveLength(1)
  })

  it('超过冷却期可再次成立', () => {
    const a = sig('leak_spike', '2026-03-10', 1, 20)
    const b = sig('leak_spike', '2026-03-10', 1, 20)
    b.startTs = new Date(a.endTs.getTime() + (DEFAULT_THRESHOLDS.eventCooldownMinutes + 5) * 60000)
    b.endTs = new Date(b.startTs.getTime() + 20 * 60000)
    expect(detectEvents([a, b])).toHaveLength(2)
  })

  it('不同类型互不影响', () => {
    const a = sig('leak_spike', '2026-03-10', 1, 20)
    const b = sig('ahi_spike', '2026-03-10', 1, 20)
    b.startTs = new Date(a.endTs.getTime() + 60000)
    b.endTs = new Date(b.startTs.getTime() + 20 * 60000)
    expect(detectEvents([a, b])).toHaveLength(2)
  })
})

describe('合并 · 同晚同类 >5 次合并为一条', () => {
  it('超过阈值合并为一条并记录合并数', () => {
    const signals = Array.from({ length: MERGE_THRESHOLD + 1 }, (_, i) =>
      sig('leak_spike', '2026-03-10', 1 + i * 2, 20),
    )
    const out = detectEvents(signals)
    expect(out).toHaveLength(1)
    expect(out[0]!.mergedCount).toBe(MERGE_THRESHOLD + 1)
  })

  it('未超过阈值不合并', () => {
    const signals = Array.from({ length: MERGE_THRESHOLD }, (_, i) =>
      sig('leak_spike', '2026-03-10', 1 + i * 2, 20),
    )
    const out = detectEvents(signals)
    expect(out).toHaveLength(MERGE_THRESHOLD)
    expect(out.every((e) => e.mergedCount === 1)).toBe(true)
  })

  it('合并后时间范围覆盖首尾', () => {
    const signals = Array.from({ length: MERGE_THRESHOLD + 1 }, (_, i) =>
      sig('leak_spike', '2026-03-10', 1 + i * 2, 20),
    )
    const out = detectEvents(signals)
    expect(out[0]!.startTs.getTime()).toBe(signals[0]!.startTs.getTime())
    expect(out[0]!.endTs.getTime()).toBe(signals[signals.length - 1]!.endTs.getTime())
  })

  it('合并后完整度取最小值', () => {
    const signals = Array.from({ length: MERGE_THRESHOLD + 1 }, (_, i) =>
      sig('leak_spike', '2026-03-10', 1 + i * 2, 20, i === 2 ? 0.5 : 1),
    )
    expect(detectEvents(signals)[0]!.dataCompleteness).toBe(0.5)
  })
})

describe('跨晚复现性 · 连续 ≥2 晚才升级', () => {
  function night(nightDate: string, types: RawSignal['type'][]): { nightDate: string; events: NightEvent[] } {
    return {
      nightDate,
      events: detectEvents(types.map((t, i) => sig(t, nightDate, 1 + i * 3, 20))),
    }
  }

  it('单晚成立保持 pending_review', () => {
    const out = escalateAcrossNights([night('2026-03-10', ['leak_spike'])])
    expect(out[0]!.status).toBe('pending_review')
    expect(out[0]!.crossNightStreak).toBe(1)
  })

  it('连续 2 晚成立：第 2 晚升级为 confirmed，第 1 晚保持 pending', () => {
    const out = escalateAcrossNights([
      night('2026-03-10', ['leak_spike']),
      night('2026-03-11', ['leak_spike']),
    ])
    // 首晚无法预知是否会复现，不升级、不打扰
    expect(out[0]!.status).toBe('pending_review')
    expect(out[1]!.status).toBe('confirmed')
    expect(out[1]!.crossNightStreak).toBe(2)
  })

  it('中间断一晚则重新计数', () => {
    const out = escalateAcrossNights([
      night('2026-03-10', ['leak_spike']),
      night('2026-03-11', ['ahi_spike']),
      night('2026-03-12', ['leak_spike']),
    ])
    const leak = out.filter((e) => e.type === 'leak_spike')
    expect(leak.every((e) => e.status === 'pending_review')).toBe(true)
  })

  it('连续 3 晚时 streak 递增', () => {
    const out = escalateAcrossNights([
      night('2026-03-10', ['leak_spike']),
      night('2026-03-11', ['leak_spike']),
      night('2026-03-12', ['leak_spike']),
    ])
    expect(out.map((e) => e.crossNightStreak)).toEqual([1, 2, 3])
  })

  it('按夜排序后计算，不依赖入参顺序', () => {
    const out = escalateAcrossNights([
      night('2026-03-12', ['leak_spike']),
      night('2026-03-10', ['leak_spike']),
      night('2026-03-11', ['leak_spike']),
    ])
    expect(out.map((e) => e.crossNightStreak)).toEqual([1, 2, 3])
  })
})

describe('事件结构', () => {
  it('携带类型、起止时间与数据完整度', () => {
    const out = detectEvents([sig('spo2_drop', '2026-03-10', 2, 30, 0.8)])
    expect(out[0]).toMatchObject({
      type: 'spo2_drop',
      nightDate: '2026-03-10',
      dataCompleteness: 0.8,
      status: 'pending_review',
    })
    expect(out[0]!.startTs).toBeInstanceOf(Date)
    expect(out[0]!.endTs).toBeInstanceOf(Date)
  })

  it('按开始时间升序', () => {
    const out = detectEvents([
      sig('ahi_spike', '2026-03-10', 5, 20),
      sig('leak_spike', '2026-03-10', 1, 20),
    ])
    expect(out[0]!.type).toBe('leak_spike')
  })

  it('空输入返回空', () => {
    expect(detectEvents([])).toEqual([])
  })
})
