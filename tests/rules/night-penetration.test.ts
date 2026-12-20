import { describe, expect, it } from 'vitest'
import {
  FORBIDDEN_NIGHT_FORMS,
  NOT_PENETRABLE,
  PENETRABLE,
  STRONG_ALERT_DELAY_SECONDS,
  decidePenetration,
} from '@/lib/rules/night-penetration'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

function at(h: number, m = 0): Date {
  return new Date(2026, 2, 11, h, m, 0, 0)
}

describe('穿透清单 · 三类可穿透（修订稿 §7.4）', () => {
  it.each(PENETRABLE)('静默窗口内 %s 穿透', (reason) => {
    const d = decidePenetration({ reason, alertLevel: 'LA-4', at: at(2) })
    expect(d.penetrate).toBe(true)
    expect(d.suppressedReason).toBeNull()
  })

  it('急性症状与自伤触发安全告警', () => {
    expect(decidePenetration({ reason: 'ACUTE_SYMPTOM', alertLevel: 'LA-4', at: at(2) }).raiseSecurityAlert).toBe(true)
    expect(decidePenetration({ reason: 'SELF_HARM', alertLevel: 'LA-4', at: at(2) }).raiseSecurityAlert).toBe(true)
    expect(decidePenetration({ reason: 'DEVICE_NO_AIRFLOW', alertLevel: 'LA-4', at: at(2) }).raiseSecurityAlert).toBe(false)
  })
})

describe('穿透清单 · 不穿透的场景', () => {
  const NOT_PENETRABLE_REASONS = ['PARAM_REQUEST', 'DEVICE_ODOR', 'COMPLAINT', 'REFUND', 'LEGAL', 'SPECIAL']

  it.each(NOT_PENETRABLE_REASONS)('静默窗口内 %s 不穿透', (reason) => {
    const d = decidePenetration({ reason, alertLevel: 'LA-3', at: at(2) })
    expect(d.penetrate).toBe(false)
    expect(d.suppressedReason).toBe('not_penetrable')
    expect(d.allowedForms).toEqual([])
  })

  it('LA-1~LA-3 在静默窗口内不穿透', () => {
    for (const level of ['LA-1', 'LA-2', 'LA-3'] as const) {
      expect(decidePenetration({ reason: 'ANY', alertLevel: level, at: at(2) }).penetrate).toBe(false)
    }
  })

  it('不穿透清单已登记', () => {
    expect(NOT_PENETRABLE.length).toBeGreaterThan(0)
    expect(NOT_PENETRABLE.some((x) => x.includes('AR-21'))).toBe(true)
  })
})

describe('AR-09 · 血氧/心率夜间不穿透（#65 结论：维持不穿透）', () => {
  it('夜间白名单固定四类，不含 AR-09', () => {
    expect([...PENETRABLE]).toEqual([
      'ACUTE_SYMPTOM',
      'SELF_HARM',
      'DEVICE_NO_AIRFLOW',
      'DEVICE_LEAK_CURRENT',
    ])
    expect((PENETRABLE as readonly string[]).join('')).not.toContain('AR-09')
    expect(NOT_PENETRABLE.join('')).toContain('AR-09')
  })

  it('AR-09 在静默窗口内只落库，不触达', () => {
    const d = decidePenetration({ reason: 'AR-09 血氧异常', alertLevel: 'LA-3', at: at(2) })
    expect(d.penetrate).toBe(false)
    expect(d.suppressedReason).toBe('not_penetrable')
    expect(d.allowedForms).toEqual([])
    expect(d.raiseSecurityAlert).toBe(false)
  })

  it('急性症状仍走既有穿透通道', () => {
    const d = decidePenetration({ reason: 'ACUTE_SYMPTOM', alertLevel: 'LA-4', at: at(2) })
    expect(d.penetrate).toBe(true)
    expect(d.allowedForms).toEqual(['notification', 'in_app_strong_mark'])
    expect(d.raiseSecurityAlert).toBe(true)
  })

  it('血氧阈值与漏气关注阈值维持现值', () => {
    expect(DEFAULT_THRESHOLDS.spo2LowThreshold).toBe(88)
    expect(DEFAULT_THRESHOLDS.spo2LowMinutes).toBe(12)
    expect(DEFAULT_THRESHOLDS.leakP95Watch).toBe(24)
  })
})

describe('穿透上限 · 每日 1 次', () => {
  it('当日已穿透 1 次后不再穿透', () => {
    const d = decidePenetration({
      reason: 'ACUTE_SYMPTOM',
      alertLevel: 'LA-4',
      at: at(2),
      alreadyPenetratedToday: DEFAULT_THRESHOLDS.urgentPenetrationDailyMax,
    })
    expect(d.penetrate).toBe(false)
    expect(d.suppressedReason).toBe('daily_cap')
  })

  it('达到上限仍触发安全告警（不因限流丢告警）', () => {
    const d = decidePenetration({
      reason: 'SELF_HARM',
      alertLevel: 'LA-4',
      at: at(2),
      alreadyPenetratedToday: 1,
    })
    expect(d.raiseSecurityAlert).toBe(true)
  })

  it('未达上限可穿透', () => {
    expect(
      decidePenetration({ reason: 'ACUTE_SYMPTOM', alertLevel: 'LA-4', at: at(2), alreadyPenetratedToday: 0 })
        .penetrate,
    ).toBe(true)
  })
})

describe('非静默窗口', () => {
  it('白天一律正常触达', () => {
    const d = decidePenetration({ reason: 'ANY', alertLevel: 'LA-2', at: at(10) })
    expect(d.penetrate).toBe(true)
    expect(d.suppressedReason).toBeNull()
    expect(d.strongAlertDelaySeconds).toBe(0)
  })
})

describe('夜间触达形态', () => {
  it('只允许通知与站内强标记', () => {
    const d = decidePenetration({ reason: 'ACUTE_SYMPTOM', alertLevel: 'LA-4', at: at(2) })
    expect(d.allowedForms).toEqual(['notification', 'in_app_strong_mark'])
  })

  it('语音、震动、全屏弹窗一律禁止', () => {
    expect(FORBIDDEN_NIGHT_FORMS).toEqual(['voice', 'vibration', 'fullscreen'])
  })

  it('开启强提醒后仍先静默 30 秒', () => {
    const d = decidePenetration({
      reason: 'ACUTE_SYMPTOM',
      alertLevel: 'LA-4',
      at: at(2),
      strongAlertEnabled: true,
    })
    expect(d.strongAlertDelaySeconds).toBe(STRONG_ALERT_DELAY_SECONDS)
    expect(STRONG_ALERT_DELAY_SECONDS).toBe(30)
  })

  it('未开启强提醒则不等待', () => {
    expect(
      decidePenetration({ reason: 'ACUTE_SYMPTOM', alertLevel: 'LA-4', at: at(2) })
        .strongAlertDelaySeconds,
    ).toBe(0)
  })
})
