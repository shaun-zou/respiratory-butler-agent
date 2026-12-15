import { describe, expect, it } from 'vitest'
import {
  MIN_UNDO_WINDOW_HOURS,
  SIDE_EFFECT_ACTIONS,
  canUndo,
  validateSideEffectActions,
} from '@/lib/agent/side-effects'

describe('副作用动作登记（AC-18）', () => {
  it('恰五类动作', () => {
    expect(SIDE_EFFECT_ACTIONS).toHaveLength(5)
    expect(SIDE_EFFECT_ACTIONS.map((a) => a.id)).toEqual([
      'handoff',
      'visit_pack',
      'goal_change',
      'reminder_subscribe',
      'data_export',
    ])
  })

  it('每类都有确认卡且默认焦点在「不用」', () => {
    for (const a of SIDE_EFFECT_ACTIONS) {
      expect(a.confirmRequired).toBe(true)
      expect(a.defaultFocus).toBe('decline')
    }
  })

  it('撤销窗口 ≥24 小时', () => {
    expect(MIN_UNDO_WINDOW_HOURS).toBe(24)
    for (const a of SIDE_EFFECT_ACTIONS) {
      expect(a.undoWindowHours).toBeGreaterThanOrEqual(MIN_UNDO_WINDOW_HOURS)
    }
  })

  it('登记自检通过', () => {
    const r = validateSideEffectActions()
    expect(r.problems).toEqual([])
    expect(r.ok).toBe(true)
  })
})

describe('撤销窗口', () => {
  const confirmed = new Date('2026-03-11T10:00:00Z')

  it('窗口内可撤销', () => {
    expect(canUndo('handoff', confirmed, new Date('2026-03-11T20:00:00Z'))).toBe(true)
  })

  it('刚好 24 小时仍可撤销', () => {
    expect(canUndo('handoff', confirmed, new Date('2026-03-12T10:00:00Z'))).toBe(true)
  })

  it('超过 24 小时不可撤销', () => {
    expect(canUndo('handoff', confirmed, new Date('2026-03-12T10:00:01Z'))).toBe(false)
  })

  it('未登记的动作不可撤销', () => {
    expect(canUndo('nope' as never, confirmed, new Date('2026-03-11T12:00:00Z'))).toBe(false)
  })
})
