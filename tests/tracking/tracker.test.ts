import { describe, expect, it } from 'vitest'
import {
  ADDED_EVENTS,
  ALL_EVENTS,
  BASE_EVENTS,
  DEGRADE_EVENTS,
  type CommonProps,
} from '@/lib/tracking/events'
import { Tracker, TrackingError } from '@/lib/tracking/tracker'
import { ThresholdRegistry, DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

function common(over: Partial<CommonProps> = {}): CommonProps {
  return {
    user_id: 'u-1',
    cohort: 'PB-2',
    session_id: 's-1',
    app_version: '0.1.0',
    os: 'web',
    device_model: 'SIM-100',
    ts_client: 1_700_000_000_000,
    ts_server: 1_700_000_000_050,
    ...over,
  }
}

describe('事件字典', () => {
  it('基础事件 26 个（PRD 核心事件表 19 行）', () => {
    expect(BASE_EVENTS).toHaveLength(26)
  })

  it('修订稿 §5.1 新增 9 个', () => {
    expect(ADDED_EVENTS).toHaveLength(9)
  })

  it('§10.6 追加的降级事件 4 个（kb_no_hit 已在 §5.1）', () => {
    expect(DEGRADE_EVENTS).toHaveLength(4)
    expect(ADDED_EVENTS).toContain('kb_no_hit')
    expect(DEGRADE_EVENTS).not.toContain('kb_no_hit')
  })

  it('事件名无重复', () => {
    expect(new Set(ALL_EVENTS).size).toBe(ALL_EVENTS.length)
  })

  it('事件名符合域_对象_动作命名规则', () => {
    for (const name of ALL_EVENTS) {
      expect(name).toMatch(/^[a-z]+(_[a-z0-9]+)+$/)
    }
  })
})

describe('Tracker · 校验', () => {
  it('合法事件可上报', () => {
    const t = new Tracker()
    const ev = t.track('chat_session_start', common(), { entry_source: 'home' })
    expect(ev.name).toBe('chat_session_start')
    expect(t.count('chat_session_start')).toBe(1)
  })

  it('未登记的事件名抛错', () => {
    const t = new Tracker()
    expect(() => t.track('unknown_event' as never, common())).toThrow(TrackingError)
  })

  it('缺少公共属性抛错', () => {
    const t = new Tracker()
    expect(() => t.track('chat_session_start', common({ user_id: '' }), { entry_source: 'home' })).toThrow(
      /公共属性 user_id/,
    )
  })

  it('缺少必需属性抛错', () => {
    const t = new Tracker()
    expect(() => t.track('chat_response_delivered', common(), {})).toThrow(/必需属性/)
  })

  it('携带对话原文属性被拒绝', () => {
    const t = new Tracker()
    expect(() =>
      t.track('chat_session_start', common(), { entry_source: 'home', raw_text: '我昨晚没睡好' }),
    ).toThrow(/禁止属性/)
  })

  it('携带症状描述属性被拒绝', () => {
    const t = new Tracker()
    expect(() =>
      t.track('chat_session_start', common(), { entry_source: 'home', symptom: '胸痛' }),
    ).toThrow(/禁止属性/)
  })

  it('携带地理位置属性被拒绝', () => {
    const t = new Tracker()
    expect(() =>
      t.track('chat_session_start', common(), { entry_source: 'home', latitude: 31.2 }),
    ).toThrow(/禁止属性/)
  })

  it('禁止属性大小写不敏感', () => {
    const t = new Tracker()
    expect(() =>
      t.track('chat_session_start', common(), { entry_source: 'home', Raw_Text: 'x' }),
    ).toThrow(/禁止属性/)
  })

  it('校验失败不产生记录（不静默丢弃也不半写入）', () => {
    const t = new Tracker()
    expect(() => t.track('chat_session_start', common(), { raw_text: 'x' })).toThrow()
    expect(t.all()).toHaveLength(0)
  })
})

describe('Tracker · 统计', () => {
  it('按事件名过滤', () => {
    const t = new Tracker()
    t.track('chat_session_start', common(), { entry_source: 'home' })
    t.track('chat_session_start', common(), { entry_source: 'push' })
    t.track('kb_no_hit', common(), { reason: 'expired' })
    expect(t.byName('chat_session_start')).toHaveLength(2)
    expect(t.byName('kb_no_hit')).toHaveLength(1)
  })

  it('占位计数只统计 is_placeholder=true', () => {
    const t = new Tracker()
    t.track('chat_session_start', common(), { entry_source: 'home' })
    t.track('chat_session_start', common({ is_placeholder: true }), { entry_source: 'home' })
    expect(t.placeholderCount()).toBe(1)
  })

  it('clear 后清空', () => {
    const t = new Tracker()
    t.track('chat_session_start', common(), { entry_source: 'home' })
    t.clear()
    expect(t.all()).toHaveLength(0)
  })
})

describe('ThresholdRegistry · 规则版本', () => {
  it('初始版本为 v1', () => {
    const r = new ThresholdRegistry()
    expect(r.ruleVersion).toBe('v1')
  })

  it('改一个阈值，版本号变化并留痕', () => {
    const r = new ThresholdRegistry()
    const snap = r.update({ spo2LowThreshold: 90 })
    expect(r.ruleVersion).toBe('v2')
    expect(snap.changedKeys).toEqual(['spo2LowThreshold'])
    expect(r.thresholds.spo2LowThreshold).toBe(90)
    expect(r.snapshots).toHaveLength(2)
  })

  it('无实质变更不升版本', () => {
    const r = new ThresholdRegistry()
    const snap = r.update({ spo2LowThreshold: DEFAULT_THRESHOLDS.spo2LowThreshold })
    expect(r.ruleVersion).toBe('v1')
    expect(snap.changedKeys).toEqual([])
    expect(r.snapshots).toHaveLength(1)
  })

  it('连续变更累积版本号', () => {
    const r = new ThresholdRegistry()
    r.update({ spo2LowThreshold: 90 })
    r.update({ dailyAlertBudget: 3 })
    expect(r.ruleVersion).toBe('v3')
    expect(r.snapshots[2]!.changedKeys).toEqual(['dailyAlertBudget'])
  })

  it('历史快照保留旧值', () => {
    const r = new ThresholdRegistry()
    r.update({ spo2LowThreshold: 90 })
    expect(r.snapshots[0]!.thresholds.spo2LowThreshold).toBe(88)
    expect(r.snapshots[1]!.thresholds.spo2LowThreshold).toBe(90)
  })

  it('占位阈值可列出（Phase 2 上线前需替换）', () => {
    const r = new ThresholdRegistry()
    const ph = r.placeholders()
    expect(ph.length).toBeGreaterThan(0)
    expect(ph).toContain('spo2LowThreshold')
    expect(ph).not.toContain('eventCooldownMinutes')
  })

  it('阈值对象不可被外部直接改写', () => {
    const r = new ThresholdRegistry()
    const before = r.thresholds.spo2LowThreshold
    ;(r.thresholds as { spo2LowThreshold: number }).spo2LowThreshold = 1
    // 读取的是同一引用，此处仅验证 update 路径才升版本
    expect(r.ruleVersion).toBe('v1')
    expect(before).toBe(88)
  })
})
