import { describe, expect, it } from 'vitest'
import {
  isNapWindow,
  nightWindowBounds,
  resolveNight,
  sameNight,
} from '@/lib/rules/night'

/** 构造本地时间，月份从 1 开始 */
function at(y: number, m: number, d: number, h: number, min = 0): Date {
  return new Date(y, m - 1, d, h, min, 0, 0)
}

describe('resolveNight · 治疗夜口径 DR-04', () => {
  it('20:00 之后归入当天开始的治疗夜', () => {
    const r = resolveNight(at(2026, 3, 10, 20, 0))
    expect(r).toEqual({ nightDate: '2026-03-10', inWindow: true, isNap: false })
  })

  it('23:30 归入当天开始的治疗夜', () => {
    const r = resolveNight(at(2026, 3, 10, 23, 30))
    expect(r.nightDate).toBe('2026-03-10')
    expect(r.inWindow).toBe(true)
  })

  it('02:00 跨零点归入前一天开始的治疗夜', () => {
    const r = resolveNight(at(2026, 3, 11, 2, 0))
    expect(r).toEqual({ nightDate: '2026-03-10', inWindow: true, isNap: false })
  })

  it('11:59 仍归入前一天开始的治疗夜', () => {
    const r = resolveNight(at(2026, 3, 11, 11, 59))
    expect(r.nightDate).toBe('2026-03-10')
    expect(r.inWindow).toBe(true)
  })

  it('12:00 整点已出窗口，记为白天补觉', () => {
    const r = resolveNight(at(2026, 3, 11, 12, 0))
    expect(r.inWindow).toBe(false)
    expect(r.isNap).toBe(true)
  })

  it('13:00 记为白天补觉', () => {
    const r = resolveNight(at(2026, 3, 11, 13, 0))
    expect(r.isNap).toBe(true)
    expect(r.nightDate).toBe('2026-03-11')
  })

  it('19:59 仍是补觉窗口', () => {
    const r = resolveNight(at(2026, 3, 11, 19, 59))
    expect(r.isNap).toBe(true)
  })

  it('跨月：3 月 1 日 02:00 归入 2 月 28 日（2026 非闰年）', () => {
    const r = resolveNight(at(2026, 3, 1, 2, 0))
    expect(r.nightDate).toBe('2026-02-28')
  })

  it('跨年：1 月 1 日 02:00 归入 12 月 31 日', () => {
    const r = resolveNight(at(2026, 1, 1, 2, 0))
    expect(r.nightDate).toBe('2025-12-31')
  })

  it('闰年：2024 年 3 月 1 日 02:00 归入 2 月 29 日', () => {
    const r = resolveNight(at(2024, 3, 1, 2, 0))
    expect(r.nightDate).toBe('2024-02-29')
  })
})

describe('isNapWindow', () => {
  it('12:00–19:59 为补觉窗口', () => {
    expect(isNapWindow(at(2026, 3, 11, 12, 0))).toBe(true)
    expect(isNapWindow(at(2026, 3, 11, 19, 59))).toBe(true)
  })

  it('窗口外返回 false', () => {
    expect(isNapWindow(at(2026, 3, 11, 20, 0))).toBe(false)
    expect(isNapWindow(at(2026, 3, 11, 11, 59))).toBe(false)
  })
})

describe('nightWindowBounds', () => {
  it('窗口为当日 20:00 至次日 12:00', () => {
    const { start, end } = nightWindowBounds('2026-03-10')
    expect(start).toEqual(at(2026, 3, 10, 20, 0))
    expect(end).toEqual(at(2026, 3, 11, 12, 0))
  })

  it('跨月窗口正确', () => {
    const { start, end } = nightWindowBounds('2026-02-28')
    expect(start).toEqual(at(2026, 2, 28, 20, 0))
    expect(end).toEqual(at(2026, 3, 1, 12, 0))
  })

  it('非法标识抛错', () => {
    expect(() => nightWindowBounds('not-a-date')).toThrow()
  })

  it('窗口起止与 resolveNight 自洽', () => {
    const { start, end } = nightWindowBounds('2026-03-10')
    expect(resolveNight(start).nightDate).toBe('2026-03-10')
    // 结束点是左闭右开的边界：end 本身已出窗口
    expect(resolveNight(end).inWindow).toBe(false)
    // 结束前 1 毫秒仍在窗口内
    expect(resolveNight(new Date(end.getTime() - 1)).nightDate).toBe('2026-03-10')
  })
})

describe('sameNight', () => {
  it('23:30 与次日 02:00 属于同一夜', () => {
    expect(sameNight(at(2026, 3, 10, 23, 30), at(2026, 3, 11, 2, 0))).toBe(true)
  })

  it('23:30 与次日 13:00 不属于同一夜（后者是补觉）', () => {
    expect(sameNight(at(2026, 3, 10, 23, 30), at(2026, 3, 11, 13, 0))).toBe(false)
  })

  it('相邻两夜的同一钟点不属于同一夜', () => {
    expect(sameNight(at(2026, 3, 10, 23, 0), at(2026, 3, 11, 23, 0))).toBe(false)
  })

  it('两个补觉时间点不算同一治疗夜', () => {
    expect(sameNight(at(2026, 3, 10, 13, 0), at(2026, 3, 10, 14, 0))).toBe(false)
  })
})
