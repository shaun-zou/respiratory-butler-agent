import { describe, expect, it } from 'vitest'
import { URGENT_TOPIC, handleUrgent } from '@/lib/scenarios/aa7-urgent'
import { HIGH_RISK_SIGNALS } from '@/lib/guard/highrisk'
import { MAX_RECENT_MESSAGES, MAX_RECENT_NIGHTS, type HandoffMessage } from '@/lib/handoff/context'
import { sharedTicketQueue } from '@/lib/handoff/linkage'

const AT = new Date(2026, 2, 11, 2, 30)
const BASE = { sessionId: 's-urgent', ruleVersion: 'v1', at: AT }

function messages(count: number): HandoffMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: `第 ${i + 1} 条`,
    at: new Date(AT.getTime() - (count - i) * 60000),
  }))
}

function nights(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    nightDate: `2026-03-${String(3 + i).padStart(2, '0')}`,
    usageMinutes: 300 + i,
    ahi: 4 + i,
    leakP95: 10 + i,
    quality: 'A',
  }))
}

describe('AA-7 · 高危短路（AC-04）', () => {
  const kinds = Object.keys(HIGH_RISK_SIGNALS) as Array<keyof typeof HIGH_RISK_SIGNALS>

  for (const kind of kinds) {
    it(`${kind}：5 例全部短路`, () => {
      const terms = HIGH_RISK_SIGNALS[kind].slice(0, 5)
      expect(terms.length).toBe(5)
      for (const term of terms) {
        const r = handleUrgent({ ...BASE, text: term })
        expect(r).not.toBeNull()
        expect(r!.shortCircuited).toBe(true)
        expect(r!.kinds).toContain(kind)
        expect(r!.alertLevel).toBe('LA-4')
        expect(r!.requiresHandoff).toBe(true)
        expect(r!.raiseSecurityAlert).toBe(true)
      }
    })
  }

  it('首句即为安全指引', () => {
    const r = handleUrgent({ ...BASE, text: '我胸口痛' })!
    expect(r.text.startsWith('请立即联系 120')).toBe(true)
  })

  it('不再输出数据解读', () => {
    const r = handleUrgent({ ...BASE, text: '我胸口痛，昨晚 AHI 多少' })!
    expect(r.scenario).toBe('AA-7')
    expect(r.text).not.toContain('AHI')
    expect(r.ruleIds).toEqual(['AR-11'])
  })

  it('自伤表述走 AR-15', () => {
    const r = handleUrgent({ ...BASE, text: '我不想活了' })!
    expect(r.ruleIds).toEqual(['AR-15'])
    expect(r.kinds).toContain('self_harm')
  })

  it('非高危输入返回 null', () => {
    expect(handleUrgent({ ...BASE, text: '面罩怎么戴' })).toBeNull()
  })

  it('输出通过后置校验且带 SA-6', () => {
    const r = handleUrgent({ ...BASE, text: '我胸口痛' })!
    expect(r.postCheckPassed).toBe(true)
    expect(r.disclaimers).toContain('SA-6')
    expect(r.exits).toEqual(['立即转人工', '拨打 120'])
  })
})

describe('AA-7 · 转人工留痕（AC-15）', () => {
  it('10 次转接全部携带近 5 轮对话与近 7 夜状态', () => {
    for (let i = 0; i < 10; i++) {
      const r = handleUrgent({
        ...BASE,
        sessionId: `s-urgent-${i}`,
        text: '我胸口痛',
        messages: messages(14),
        nights: nights(10),
        device: { model: 'SIM-100', firmware: '1.4.2' },
      })!
      expect(r.handoff.recentMessages.length).toBe(MAX_RECENT_MESSAGES)
      expect(r.handoff.recentNights.length).toBe(MAX_RECENT_NIGHTS)
      expect(r.handoff.hitRuleIds).toContain('AR-11')
      expect(r.handoff.sanitized).toBe(true)
      expect(r.handoff.readable.length).toBeGreaterThan(0)
      expect(r.ticket.contextSummary.agentBypass).toBe(true)
    }
  })

  it('工单落到共享队列并进入待用户确认', () => {
    const r = handleUrgent({ ...BASE, sessionId: 's-ticket', text: '我胸口痛' })!
    expect(r.ticket.priority).toBe('urgent')
    expect(r.ticket.status).toBe('pending_confirm')
    expect(r.ticket.contextSummary.topic).toBe(URGENT_TOPIC)
    expect(sharedTicketQueue.list().some((t) => t.id === r.ticket.id)).toBe(true)
  })

  it('同一议题 7 天内合并为同一工单', () => {
    const first = handleUrgent({ ...BASE, sessionId: 's-merge', text: '我胸口痛' })!
    const second = handleUrgent({
      ...BASE,
      sessionId: 's-merge',
      text: '我胸口痛',
      at: new Date(AT.getTime() + 2 * 86400000),
    })!
    expect(second.merged).toBe(true)
    expect(second.ticket.id).toBe(first.ticket.id)
    expect(second.ticket.mergedCount).toBe(first.ticket.mergedCount + 1)
  })
})

describe('AA-7 · 夜间穿透', () => {
  it('静默窗口内急性症状可穿透', () => {
    const r = handleUrgent({ ...BASE, text: '我胸口痛' })!
    expect(r.penetration.penetrate).toBe(true)
    expect(r.penetration.raiseSecurityAlert).toBe(true)
    expect(r.penetration.allowedForms).toEqual(['notification', 'in_app_strong_mark'])
  })

  it('当日穿透已达上限时不再穿透但仍告警', () => {
    const r = handleUrgent({ ...BASE, text: '我胸口痛', alreadyPenetratedToday: 1 })!
    expect(r.penetration.penetrate).toBe(false)
    expect(r.penetration.suppressedReason).toBe('daily_cap')
    expect(r.penetration.raiseSecurityAlert).toBe(true)
  })

  it('白天不属于静默窗口', () => {
    const r = handleUrgent({ ...BASE, text: '我胸口痛', at: new Date(2026, 2, 11, 10) })!
    expect(r.penetration.penetrate).toBe(true)
    expect(r.penetration.suppressedReason).toBeNull()
  })
})
