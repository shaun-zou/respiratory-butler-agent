import { describe, expect, it } from 'vitest'
import {
  READINESS_GROUPS,
  READINESS_ITEMS,
  emptyReadiness,
  groupReadiness,
  parseReadiness,
  readinessView,
  serializeReadiness,
  toggleReadiness,
  toggleReadinessGroup,
} from '@/lib/prep/readiness'

const NOW = new Date(2026, 2, 10, 20, 30, 0)

describe('PG-09 · 睡前就绪清单（FR-PREP-10）', () => {
  it('固定 5 项：水位 / 面罩 / 头带 / 电量 / 管路', () => {
    expect(READINESS_ITEMS.map((i) => i.label)).toEqual(['水位', '面罩', '头带', '电量', '管路'])
    expect(READINESS_ITEMS.map((i) => i.id)).toEqual(['water', 'mask', 'headband', 'battery', 'tube'])
  })

  it('勾选后 24 小时内不重复提醒', () => {
    const state = toggleReadiness(emptyReadiness(), 'mask', NOW)
    const view = readinessView(state, new Date(NOW.getTime() + 23 * 3600 * 1000))
    const mask = view.items.find((i) => i.id === 'mask')!
    expect(mask.done).toBe(true)
    expect(mask.suppressed).toBe(true)
    expect(view.doneCount).toBe(1)
    expect(view.remaining).toBe(4)
  })

  it('超过 24 小时后恢复为待确认，重新提醒', () => {
    const state = toggleReadiness(emptyReadiness(), 'mask', NOW)
    const view = readinessView(state, new Date(NOW.getTime() + 25 * 3600 * 1000))
    const mask = view.items.find((i) => i.id === 'mask')!
    expect(mask.done).toBe(false)
    expect(mask.suppressed).toBe(false)
    expect(view.remaining).toBe(5)
  })

  it('全绿给一句「今天可以了」', () => {
    let state = emptyReadiness()
    for (const item of READINESS_ITEMS) state = toggleReadiness(state, item.id, NOW)
    const view = readinessView(state, NOW)
    expect(view.allDone).toBe(true)
    expect(view.summary).toBe('今天可以了。')
  })

  it('再次点击取消勾选', () => {
    const state = toggleReadiness(toggleReadiness(emptyReadiness(), 'tube', NOW), 'tube', NOW)
    expect(readinessView(state, NOW).items.find((i) => i.id === 'tube')?.done).toBe(false)
  })

  it('本地存储坏数据回到空状态，不抛错', () => {
    expect(parseReadiness('not-json')).toEqual(emptyReadiness())
    expect(parseReadiness(serializeReadiness({ completed: { water: 'bad' } }))).toEqual(emptyReadiness())
  })

  it('对外 3 条（3 组 5 检查点），组完成 = 组内全部完成（Q9）', () => {
    expect(READINESS_GROUPS).toHaveLength(3)
    let state = emptyReadiness()
    state = toggleReadiness(state, 'mask', NOW)
    const half = readinessView(state, NOW)
    expect(half.rowTotal).toBe(3)
    expect(half.rowDoneCount).toBe(0)

    state = toggleReadiness(state, 'headband', NOW)
    const full = readinessView(state, NOW)
    expect(full.rowDoneCount).toBe(1)
    expect(groupReadiness(full).find((g) => g.id === 'mask_headband')?.done).toBe(true)
    expect(full.summary).toContain('2 条')
  })

  it('组级勾选 = 组内全部完成；取消 = 组内全部清除', () => {
    const on = toggleReadinessGroup(emptyReadiness(), 'tube_power', NOW)
    const view = readinessView(on, NOW)
    expect(view.rowDoneCount).toBe(1)
    expect(view.items.filter((i) => i.done).map((i) => i.id).sort()).toEqual(['battery', 'tube'])

    const off = toggleReadinessGroup(on, 'tube_power', NOW)
    expect(readinessView(off, NOW).rowDoneCount).toBe(0)
  })
})
