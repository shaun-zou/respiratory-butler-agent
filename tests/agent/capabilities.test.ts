import { describe, expect, it } from 'vitest'
import { CAPABILITY_COUNT, UNAVAILABLE_STATUS, capabilityList } from '@/lib/agent/capabilities'

const BASE = {
  deviceModel: 'SIM-100',
  latestNight: '2026-03-31',
  sampleNights: 12,
  handoffOpen: true,
  nightMinimal: false,
}

describe('PG-06 · 能力入口清单（FR-CHAT-03）', () => {
  it('固定 6 项，一行一能力', () => {
    const items = capabilityList(BASE)
    expect(items).toHaveLength(CAPABILITY_COUNT)
    expect(items.map((i) => i.id)).toEqual(['data', 'wear', 'pairing', 'reports', 'handoff', 'chronic'])
    expect(items.every((i) => i.boundary.length > 0)).toBe(true)
  })

  it('未开通项标注「首发版本不含」并给替代路径', () => {
    const chronic = capabilityList(BASE).find((i) => i.id === 'chronic')!
    expect(chronic.available).toBe(false)
    expect(chronic.status).toBe(UNAVAILABLE_STATUS)
    expect(chronic.note).toBeTruthy()
  })

  it('状态来自真实数据：设备、样本、服务时段', () => {
    const withDevice = capabilityList(BASE).find((i) => i.id === 'pairing')!
    expect(withDevice.status).toContain('SIM-100')

    const noDevice = capabilityList({ ...BASE, deviceModel: null }).find((i) => i.id === 'pairing')!
    expect(noDevice.status).toContain('还没有绑定设备')

    const closed = capabilityList({ ...BASE, handoffOpen: false }).find((i) => i.id === 'handoff')!
    expect(closed.status).toContain('留言')

    const empty = capabilityList({ ...BASE, latestNight: null }).find((i) => i.id === 'data')!
    expect(empty.status).toBe('昨夜数据未上报')
  })

  it('夜间极简时段如实反映在状态里', () => {
    const wear = capabilityList({ ...BASE, nightMinimal: true }).find((i) => i.id === 'wear')!
    expect(wear.status).toContain('夜间极简')
  })

  it('所有入口都指向统一对话流或既有承接页', () => {
    for (const item of capabilityList(BASE)) {
      expect(item.href.startsWith('/chat') || item.href === '/handoff').toBe(true)
    }
  })
})
