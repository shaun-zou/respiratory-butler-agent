import { describe, expect, it } from 'vitest'
import {
  CRISIS_RETENTION_YEARS,
  MB4_RETENTION_MONTHS,
  RETENTION_POLICY,
  TICKET_RETENTION_YEARS,
} from '@/lib/privacy/retention'
import {
  SERVICE_END_HOUR,
  SERVICE_HOURS_LABEL,
  SERVICE_START_HOUR,
  serviceWindowState,
} from '@/lib/handoff/service-window'
import { ledgerItem } from '@/lib/placeholder'

describe('数据留存期（2026-12-20 负责人确认）', () => {
  it('工单 1 年、危机记录 3 年、MC-4 ≥18 个月', () => {
    expect(TICKET_RETENTION_YEARS).toBe(1)
    expect(CRISIS_RETENTION_YEARS).toBe(3)
    expect(MB4_RETENTION_MONTHS).toBe(18)
    expect(RETENTION_POLICY).toEqual({ ticketYears: 1, crisisYears: 3, mb4Months: 18 })
  })

  it('与占位符台账确认值一致', () => {
    expect(ledgerItem('ticket_retention')?.status).toBe('confirmed')
    expect(ledgerItem('ticket_retention')?.currentValue).toBe(`工单 ${TICKET_RETENTION_YEARS} 年`)
    expect(ledgerItem('mb4_retention')?.status).toBe('confirmed')
    expect(ledgerItem('mb4_retention')?.currentValue).toBe(`≥${MB4_RETENTION_MONTHS} 个月`)
  })
})

describe('人工服务时段 09:00–21:00（2026-12-20 负责人确认）', () => {
  it('常量与台账一致', () => {
    expect(SERVICE_START_HOUR).toBe(9)
    expect(SERVICE_END_HOUR).toBe(21)
    expect(SERVICE_HOURS_LABEL).toBe('每日 9:00–21:00')
    expect(ledgerItem('agent_service_hours')?.currentValue).toBe(SERVICE_HOURS_LABEL)
    expect(ledgerItem('agent_service_hours')?.status).toBe('confirmed')
  })

  it('时段边界左闭右开', () => {
    const at = (hour: number, minute = 0) => new Date(2026, 2, 10, hour, minute, 0, 0)
    expect(serviceWindowState(at(9)).open).toBe(true)
    expect(serviceWindowState(at(20, 59)).open).toBe(true)
    expect(serviceWindowState(at(21)).open).toBe(false)
    expect(serviceWindowState(at(8, 59)).open).toBe(false)
  })
})
