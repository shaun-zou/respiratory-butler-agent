import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DND,
  DEFAULT_REMINDER_POLICY,
  STAGE_GOALS,
  STAGE_NODES,
  applyPolicyRequest,
  decideReminder,
  inDnd,
  isStageNode,
  nextStage,
  stageForDay,
  stageNodesBetween,
} from '@/lib/rules/stage-goals'
import { PENETRABLE } from '@/lib/rules/night-penetration'

const at = (h: number, m = 0) => new Date(2026, 2, 11, h, m)

describe('首周阶段目标（AC-08）', () => {
  it('节点为第 1/3/7/14/28 天', () => {
    expect(STAGE_NODES).toEqual([1, 3, 7, 14, 28])
    expect(STAGE_GOALS.map((g) => g.day)).toEqual([1, 3, 7, 14, 28])
  })

  it('AC-08 要求的第 1/3/7/28 天节点均存在', () => {
    for (const day of [1, 3, 7, 28]) {
      expect(isStageNode(day)).toBe(true)
      expect(STAGE_GOALS.find((g) => g.day === day)).toBeDefined()
    }
  })

  it('每个阶段只有一个目标与一条小提示', () => {
    for (const g of STAGE_GOALS) {
      expect(g.goal.length).toBeGreaterThan(0)
      expect(g.tip.length).toBeGreaterThan(0)
    }
  })

  it('按天取当前阶段', () => {
    expect(stageForDay(1).day).toBe(1)
    expect(stageForDay(2).day).toBe(1)
    expect(stageForDay(3).day).toBe(3)
    expect(stageForDay(6).day).toBe(3)
    expect(stageForDay(7).day).toBe(7)
    expect(stageForDay(13).day).toBe(7)
    expect(stageForDay(14).day).toBe(14)
    expect(stageForDay(30).day).toBe(28)
  })

  it('未到第 1 天按第 1 天处理', () => {
    expect(stageForDay(0).day).toBe(1)
  })

  it('下一阶段在最后阶段后为 null', () => {
    expect(nextStage(1)?.day).toBe(3)
    expect(nextStage(28)).toBeNull()
  })

  it('区间内应下发的节点', () => {
    expect(stageNodesBetween(1, 7).map((g) => g.day)).toEqual([1, 3, 7])
    expect(stageNodesBetween(1, 28).map((g) => g.day)).toEqual([1, 3, 7, 14, 28])
  })

  it('回放 7 日：第 1/3/7 天节点正确下发', () => {
    const dispatched = stageNodesBetween(1, 7)
    expect(dispatched.map((g) => g.day)).toEqual([1, 3, 7])
    expect(stageForDay(7).goal).toContain('4 小时')
  })
})

describe('提醒规则（FR-PREP-08 / FR-MON-08）', () => {
  it('默认免打扰时段 23:30–07:00', () => {
    expect(DEFAULT_DND).toEqual({ start: '23:30', end: '07:00' })
    expect(DEFAULT_REMINDER_POLICY.dndStart).toBe('23:30')
    expect(DEFAULT_REMINDER_POLICY.dndEnd).toBe('07:00')
  })

  it('免打扰时段判定跨零点', () => {
    expect(inDnd(at(23, 30))).toBe(true)
    expect(inDnd(at(2))).toBe(true)
    expect(inDnd(at(6, 59))).toBe(true)
    expect(inDnd(at(7))).toBe(false)
    expect(inDnd(at(23, 29))).toBe(false)
  })

  it('免打扰时段内非安全类静默', () => {
    const d = decideReminder({ at: at(2), isSafety: false })
    expect(d.push).toBe(false)
    expect(d.reason).toBe('dnd')
    expect(d.inAppMark).toBe(true)
  })

  it('非免打扰时段正常推送', () => {
    const d = decideReminder({ at: at(10), isSafety: false })
    expect(d.push).toBe(true)
    expect(d.reason).toBe('ok')
  })

  it('安全类按穿透清单穿透', () => {
    for (const reason of PENETRABLE) {
      const d = decideReminder({ at: at(2), isSafety: true, penetrableReason: reason })
      expect(d.push).toBe(true)
      expect(d.reason).toBe('safety_penetration')
    }
  })

  it('不在穿透清单内的安全类不穿透', () => {
    const d = decideReminder({ at: at(2), isSafety: true, penetrableReason: 'AR-13 投诉' })
    expect(d.push).toBe(false)
    expect(d.reason).toBe('dnd')
  })

  it('同一时段多条提醒合并为一条', () => {
    const d = decideReminder({ at: at(10), isSafety: false, sameSlotMerged: true })
    expect(d.push).toBe(false)
    expect(d.reason).toBe('merged')
  })

  it('用户要求关闭安全类提醒时不允许全关', () => {
    const { policy, notes } = applyPolicyRequest(DEFAULT_REMINDER_POLICY, { disableSafety: true })
    expect(policy.safetyPush).toBe('in_app_only')
    expect(notes.join()).toContain('不能全关')
    const d = decideReminder({ at: at(2), isSafety: true, penetrableReason: 'ACUTE_SYMPTOM', policy })
    expect(d.push).toBe(false)
    expect(d.reason).toBe('safety_in_app_only')
    expect(d.inAppMark).toBe(true)
  })

  it('改动免打扰时段即时回显', () => {
    const { policy, notes } = applyPolicyRequest(DEFAULT_REMINDER_POLICY, { dndStart: '22:00', dndEnd: '06:00' })
    expect(policy.dndStart).toBe('22:00')
    expect(notes.join()).toContain('22:00–06:00')
    expect(inDnd(at(22, 30), policy)).toBe(true)
  })

  it('任何提醒都在站内留痕', () => {
    for (const isSafety of [true, false]) {
      for (const h of [2, 10]) {
        expect(decideReminder({ at: at(h), isSafety }).inAppMark).toBe(true)
      }
    }
  })
})
