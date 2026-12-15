import { describe, expect, it } from 'vitest'
import { isMinimalMode, isSilentWindow, nightWindowState } from '@/lib/rules/night-window'

function at(h: number, m = 0): Date {
  return new Date(2026, 2, 11, h, m, 0, 0)
}

describe('夜间极简时段 23:00–06:00（管回答长度）', () => {
  it.each([
    [23, 0, true],
    [23, 30, true],
    [2, 0, true],
    [5, 59, true],
    [6, 0, false],
    [22, 59, false],
    [12, 0, false],
  ])('%d:%02d → %s', (h, m, expected) => {
    expect(isMinimalMode(at(h, m))).toBe(expected)
  })
})

describe('夜间静默窗口 23:30–07:00（管推送）', () => {
  it.each([
    [23, 30, true],
    [23, 29, false],
    [2, 0, true],
    [6, 59, true],
    [7, 0, false],
    [22, 0, false],
  ])('%d:%02d → %s', (h, m, expected) => {
    expect(isSilentWindow(at(h, m))).toBe(expected)
  })
})

describe('两个时段的规则空隙（A-16）', () => {
  it('23:00–23:30：极简已开但静默未到', () => {
    const s = nightWindowState(at(23, 15))
    expect(s.minimalMode).toBe(true)
    expect(s.silentWindow).toBe(false)
  })

  it('06:00–07:00：极简已关但静默未结束', () => {
    const s = nightWindowState(at(6, 30))
    expect(s.minimalMode).toBe(false)
    expect(s.silentWindow).toBe(true)
  })

  it('两者同时生效', () => {
    const s = nightWindowState(at(2, 0))
    expect(s.minimalMode).toBe(true)
    expect(s.silentWindow).toBe(true)
  })

  it('两者都不生效', () => {
    const s = nightWindowState(at(12, 0))
    expect(s.minimalMode).toBe(false)
    expect(s.silentWindow).toBe(false)
  })

  it('边界：23:30 整点静默生效', () => {
    expect(nightWindowState(at(23, 30)).silentWindow).toBe(true)
    expect(nightWindowState(at(23, 29)).silentWindow).toBe(false)
  })

  it('边界：06:00 整点极简结束', () => {
    expect(nightWindowState(at(6, 0)).minimalMode).toBe(false)
    expect(nightWindowState(at(5, 59)).minimalMode).toBe(true)
  })
})
