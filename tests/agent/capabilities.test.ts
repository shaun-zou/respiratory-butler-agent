import { describe, expect, it } from 'vitest'
import { CAPABILITY_COUNT, UNAVAILABLE_STATUS, capabilityList } from '@/lib/agent/capabilities'

const BASE = {
  deviceModel: 'SIM-100',
  latestNight: '2026-03-31',
  sampleNights: 12,
  nightMinimal: false,
}

describe('PG-06 · 能力入口清单（FR-CHAT-03，Q3 裁决）', () => {
  it('固定 6 项，与首页五项并轨为六大能力', () => {
    const items = capabilityList(BASE)
    expect(items).toHaveLength(CAPABILITY_COUNT)
    expect(items.map((i) => i.id)).toEqual([
      'prepare',
      'monitor',
      'reports',
      'chronic',
      'lifestyle',
      'chat',
    ])
    expect(items.map((i) => i.label)).toEqual([
      '智能准备',
      '实时监测',
      '报告与洞察',
      '慢病管理',
      '生活方式',
      '智能交互',
    ])
    expect(items.every((i) => i.boundary.length > 0)).toBe(true)
  })

  it('转人工不计入能力入口（Q3）', () => {
    expect(capabilityList(BASE).map((i) => i.id as string)).not.toContain('handoff')
    expect(capabilityList(BASE).some((i) => i.label.includes('人工服务'))).toBe(false)
  })

  it('第 6 项为智能交互，指向输入框', () => {
    const chat = capabilityList(BASE).find((i) => i.id === 'chat')!
    expect(chat.available).toBe(true)
    expect(chat.href).toContain('/chat?focus=input')
  })

  it('生活方式 P1 按 PG-16 开放，保留对话入口与直接打开页', () => {
    const lifestyle = capabilityList(BASE).find((i) => i.id === 'lifestyle')!
    expect(lifestyle.available).toBe(true)
    expect(lifestyle.status).not.toBe(UNAVAILABLE_STATUS)
    expect(lifestyle.pageHref).toBe('/lifestyle')
    expect(lifestyle.href.startsWith('/chat')).toBe(true)
    expect(lifestyle.boundary).toContain('不承诺')
    expect(lifestyle.note).toBeUndefined()
  })

  it('状态来自真实数据：最近一夜、夜晚数、夜间简短模式', () => {
    const reports = capabilityList(BASE).find((i) => i.id === 'reports')!
    expect(reports.status).toContain('有 12 个夜晚可用')

    const empty = capabilityList({ ...BASE, latestNight: null }).find((i) => i.id === 'reports')!
    expect(empty.status).toBe('昨夜数据未上报')

    const monitor = capabilityList(BASE).find((i) => i.id === 'monitor')!
    expect(monitor.status).toBe('设备运行中')

    const night = capabilityList({ ...BASE, nightMinimal: true }).find((i) => i.id === 'monitor')!
    expect(night.status).toContain('夜间简短模式')
  })

  it('所有入口都指向统一对话流或既有承接页', () => {
    for (const item of capabilityList(BASE)) {
      expect(item.href.startsWith('/chat')).toBe(true)
      if (item.pageHref) expect(item.pageHref.startsWith('/')).toBe(true)
    }
  })

  it('主按钮标签与实际落地一致：慢病管理写「去准备…材料」，不写「去对话」', () => {
    const chronic = capabilityList({ ...BASE, cohort: 'PB-2' }).find((i) => i.id === 'chronic')!
    // 该入口经对话直接落到 /reports/visit-pack，标签必须写实际动作
    expect(chronic.pageHref).toBe('/reports/visit-pack')
    expect(chronic.actionLabel).toBe('去准备复诊材料')

    const untreated = capabilityList({ ...BASE, cohort: 'PB-3' }).find((i) => i.id === 'chronic')!
    expect(untreated.actionLabel).toBe('去准备就诊材料')

    // 其余入口保持「去对话」
    for (const item of capabilityList({ ...BASE, cohort: 'PB-2' })) {
      if (item.id === 'chronic') continue
      expect(item.actionLabel, `${item.id} 不应改写动作标签`).toBeUndefined()
    }
  })
})
