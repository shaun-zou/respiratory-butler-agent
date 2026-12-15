import { describe, expect, it } from 'vitest'
import {
  OVERLAY_DAILY_MAX,
  OVERLAY_WEEKLY_MAX,
  overlayCounts,
  parseOverlay,
  recordOverlay,
  shouldShowOverlay,
} from '@/lib/guard/overlay'

const DAY = 24 * 3600 * 1000
const T0 = new Date(2026, 2, 10, 9, 0, 0)

describe('PG-19 · 免责声明浮层频次（FR-CHAT-08）', () => {
  it('首次进入展示一次，当天不再重复', () => {
    const first = shouldShowOverlay([], T0)
    expect(first.show).toBe(true)
    expect(first.reason).toBe('first')

    const stamps = recordOverlay([], T0)
    const again = shouldShowOverlay(stamps, new Date(T0.getTime() + 3600 * 1000))
    expect(again.show).toBe(false)
    expect(again.reason).toBe('daily_cap')
    expect(again.counts.today).toBe(OVERLAY_DAILY_MAX)
  })

  it('次日可再展示一次，但 7 天内不超过 2 次', () => {
    const stamps = recordOverlay(recordOverlay([], T0), new Date(T0.getTime() + DAY))
    const decision = shouldShowOverlay(stamps, new Date(T0.getTime() + 2 * DAY))
    expect(decision.show).toBe(false)
    expect(decision.reason).toBe('weekly_cap')
    expect(decision.counts.week).toBe(OVERLAY_WEEKLY_MAX)
  })

  it('超过 7 天后重新可用', () => {
    const stamps = recordOverlay(recordOverlay([], T0), new Date(T0.getTime() + DAY))
    const decision = shouldShowOverlay(stamps, new Date(T0.getTime() + 8 * DAY))
    expect(decision.show).toBe(true)
    expect(decision.counts.week).toBeLessThan(OVERLAY_WEEKLY_MAX)
  })

  it('周窗口按滚动 7 天统计，不按自然周', () => {
    const stamps = [new Date(T0.getTime() - 6 * DAY).toISOString()]
    expect(overlayCounts(stamps, T0).week).toBe(1)
    const older = [new Date(T0.getTime() - 7 * DAY - 1000).toISOString()]
    expect(overlayCounts(older, T0).week).toBe(0)
  })

  it('本地坏数据不影响展示判定', () => {
    expect(parseOverlay('not-json')).toEqual([])
    expect(shouldShowOverlay(parseOverlay('{"x":1}'), T0).show).toBe(true)
  })
})
