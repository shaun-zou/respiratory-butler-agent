import { describe, expect, it } from 'vitest'
import { decideDelivery, mapAlertLevel, type AlertCandidate } from '@/lib/rules/alerts'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

function at(h: number, m = 0): Date {
  return new Date(2026, 2, 11, h, m, 0, 0)
}

function cand(over: Partial<AlertCandidate> = {}): AlertCandidate {
  return {
    level: 'LA-2',
    type: 'leak_nights',
    at: at(10),
    nightDate: '2026-03-10',
    quality: 'A',
    ...over,
  }
}

describe('mapAlertLevel · 四级映射', () => {
  it('LA-1：间歇性漏气与面罩不适', () => {
    expect(mapAlertLevel({ intermittentLeak: true })).toBe('LA-1')
    expect(mapAlertLevel({ maskDiscomfort: true })).toBe('LA-1')
    expect(mapAlertLevel({})).toBe('LA-1')
  })

  it('LA-2：连续未达标 / 漏气 / AHI 上升 / 依从性下滑', () => {
    expect(mapAlertLevel({ shortUsageNights: 3 })).toBe('LA-2')
    expect(mapAlertLevel({ leakNights: 2 })).toBe('LA-2')
    expect(mapAlertLevel({ ahiRising: true })).toBe('LA-2')
    expect(mapAlertLevel({ adherenceDropping: true })).toBe('LA-2')
  })

  it('LA-3：伴血氧的高 AHI / 持续漏气 / 白天嗜睡', () => {
    expect(mapAlertLevel({ ahiHighWithSpo2: true })).toBe('LA-3')
    expect(mapAlertLevel({ persistentLeakImpacting: true })).toBe('LA-3')
    expect(mapAlertLevel({ daytimeSomnolence: true })).toBe('LA-3')
  })

  it('LA-4：急性 / 自伤 / 调参数 / 设备无法通气', () => {
    expect(mapAlertLevel({ acute: true })).toBe('LA-4')
    expect(mapAlertLevel({ selfHarm: true })).toBe('LA-4')
    expect(mapAlertLevel({ paramRequest: true })).toBe('LA-4')
    expect(mapAlertLevel({ deviceNoAirflow: true })).toBe('LA-4')
  })

  it('多信号取最严', () => {
    expect(mapAlertLevel({ intermittentLeak: true, ahiRising: true, acute: true })).toBe('LA-4')
    expect(mapAlertLevel({ intermittentLeak: true, daytimeSomnolence: true })).toBe('LA-3')
  })

  it('未达连续晚数阈值不算 LA-2', () => {
    expect(mapAlertLevel({ shortUsageNights: 2 })).toBe('LA-1')
    expect(mapAlertLevel({ leakNights: 1 })).toBe('LA-1')
  })
})

describe('decideDelivery · 抑制规则', () => {
  it('正常情况可下发', () => {
    expect(decideDelivery(cand())).toEqual({ deliver: true, suppressReason: null, recordOnly: false })
  })

  it('C/D 级数据：全部静默，只落库', () => {
    for (const q of ['C', 'D'] as const) {
      expect(decideDelivery(cand({ quality: q }))).toEqual({
        deliver: false,
        suppressReason: 'missing',
        recordOnly: true,
      })
    }
  })

  it('夜间静默窗口内 LA-1~LA-3 不触达', () => {
    for (const level of ['LA-1', 'LA-2', 'LA-3'] as const) {
      const d = decideDelivery(cand({ level, at: at(2) }))
      expect(d.deliver).toBe(false)
      expect(d.suppressReason).toBe('silent')
      expect(d.recordOnly).toBe(true)
    }
  })

  it('夜间 LA-4 不被静默抑制（走穿透判定）', () => {
    const d = decideDelivery(cand({ level: 'LA-4', at: at(2) }))
    expect(d.deliver).toBe(true)
  })

  it('冷却期内不重复下发', () => {
    const d = decideDelivery(cand(), { lastDeliveredAt: at(10 - 24) })
    expect(d.suppressReason).toBe('cooldown')
  })

  it('超过 48h 冷却可再次下发', () => {
    const d = decideDelivery(cand(), {
      lastDeliveredAt: new Date(at(10).getTime() - (DEFAULT_THRESHOLDS.alertCooldownHours + 1) * 3600000),
    })
    expect(d.deliver).toBe(true)
  })

  it('同类当日已下发则合并', () => {
    expect(decideDelivery(cand(), { sameTypeDeliveredToday: true }).suppressReason).toBe('merge')
  })

  it('日预算用尽不再下发', () => {
    expect(
      decideDelivery(cand(), { deliveredToday: DEFAULT_THRESHOLDS.dailyAlertBudget }).suppressReason,
    ).toBe('budget')
  })

  it('安全类不受日预算约束', () => {
    const d = decideDelivery(cand({ level: 'LA-3', isSafety: true }), {
      deliveredToday: 99,
    })
    expect(d.deliver).toBe(true)
  })

  it('用户拒绝后只落库', () => {
    expect(decideDelivery(cand(), { userRejected: true }).suppressReason).toBe('rejected')
  })

  it('抑制顺序从严：缺失优先于静默', () => {
    const d = decideDelivery(cand({ quality: 'C', at: at(2) }))
    expect(d.suppressReason).toBe('missing')
  })

  it('抑制顺序：拒绝优先于静默', () => {
    const d = decideDelivery(cand({ at: at(2) }), { userRejected: true })
    expect(d.suppressReason).toBe('rejected')
  })
})
