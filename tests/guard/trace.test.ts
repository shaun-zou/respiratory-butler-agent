import { describe, expect, it } from 'vitest'
import { refusalTrace } from '@/lib/guard/trace'

describe('PG-17 · 拒答是否留痕（FR-CHAT-06，AA-6）', () => {
  it('边界拒答已落库时展示留痕与规则编号', () => {
    const trace = refusalTrace({
      scenario: 'AA-6',
      tier: 'LB-3',
      ruleIds: ['AR-21'],
      auditRecorded: true,
    })
    expect(trace.recorded).toBe(true)
    expect(trace.ruleIds).toEqual(['AR-21'])
    expect(trace.note).toContain('不含对话正文')
  })

  it('高危场景按档位留痕', () => {
    const trace = refusalTrace({
      scenario: 'AA-7',
      tier: 'LB-4',
      ruleIds: ['AR-18'],
      auditRecorded: true,
    })
    expect(trace.recorded).toBe(true)
  })

  it('普通回答不展示留痕', () => {
    const trace = refusalTrace({
      scenario: 'AA-2',
      tier: 'LB-1',
      ruleIds: ['AR-01'],
      auditRecorded: true,
    })
    expect(trace.recorded).toBe(false)
    expect(trace.note).toBeNull()
  })

  it('留痕写入失败时不谎报已留痕', () => {
    const trace = refusalTrace({
      scenario: 'AA-6',
      tier: 'LB-3',
      ruleIds: ['AR-21'],
      auditRecorded: false,
    })
    expect(trace.recorded).toBe(false)
    expect(trace.note).toBeNull()
  })
})
