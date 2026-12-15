import { describe, expect, it } from 'vitest'
import {
  SERVICE_HOURS_LABEL,
  serviceWindowState,
} from '@/lib/handoff/service-window'

function at(hour: number, minute = 0): Date {
  return new Date(2026, 2, 10, hour, minute, 0, 0)
}

describe('PG-18 · 转人工服务时段（FR-CHAT-07 / HO 二、五节）', () => {
  it('服务时段内可转接，也可留言与预约回电', () => {
    const state = serviceWindowState(at(10))
    expect(state.open).toBe(true)
    expect(state.canTransfer).toBe(true)
    expect(state.canMessage).toBe(true)
    expect(state.canCallback).toBe(true)
    expect(state.hours).toBe(SERVICE_HOURS_LABEL)
    expect(state.notice).toContain(SERVICE_HOURS_LABEL)
    expect(state.notice).toContain('可转接人工')
  })

  it('非服务时段只留留言与回电，不显示转接（PG-18 状态补充）', () => {
    const state = serviceWindowState(at(22))
    expect(state.open).toBe(false)
    expect(state.canTransfer).toBe(false)
    expect(state.canMessage).toBe(true)
    expect(state.canCallback).toBe(true)
    expect(state.notice).toContain('留言')
    expect(state.notice).toContain('120')
  })

  it('边界时刻按左闭右开处理', () => {
    expect(serviceWindowState(at(9)).open).toBe(true)
    expect(serviceWindowState(at(8, 59)).open).toBe(false)
    expect(serviceWindowState(at(20, 59)).open).toBe(true)
    expect(serviceWindowState(at(21, 0)).open).toBe(false)
  })
})
