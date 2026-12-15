import { describe, expect, it } from 'vitest'
import { PAIRING_TOPIC } from '@/lib/scenarios/aa1-pairing'
import { buildPairingView, type PairingDeviceInfo } from '@/lib/setup/pairing-view'

const DEVICE: PairingDeviceInfo = { model: 'SIM-100', firmware: '1.4.2', runHours: 42 }

describe('PG-07 · 配对与自检（FR-PREP-01/02，AA-1，AC-07）', () => {
  it('引导态固定三步，不在页面里另加步骤', () => {
    const v = buildPairingView({ device: DEVICE, attempts: [] })
    expect(v.stage).toBe('guide')
    expect(v.steps).toHaveLength(3)
    expect(v.steps.map((s) => s.id)).toEqual(['scan', 'connect', 'selfcheck'])
    expect(v.currentStep?.id).toBe('scan')
    expect(v.requiresHandoff).toBe(false)
  })

  it('未绑定设备给空态，但仍能开始第一步', () => {
    const v = buildPairingView({ device: null, attempts: [] })
    expect(v.bound).toBe(false)
    expect(v.deviceFacts).toEqual([])
    expect(v.stage).toBe('guide')
  })

  it('失败 3 次给自查清单并转人工（设备配对议题）', () => {
    const v = buildPairingView({
      device: DEVICE,
      attempts: [
        { step: 'scan', ok: false },
        { step: 'connect', ok: false },
        { step: 'selfcheck', ok: false },
      ],
    })
    expect(v.failures).toBe(3)
    expect(v.stage).toBe('handoff')
    expect(v.requiresHandoff).toBe(true)
    expect(v.handoffTopic).toBe(PAIRING_TOPIC)
    expect(v.checklist.length).toBeGreaterThan(0)
  })

  it('用户喊「卡住了」立即给自查与人工入口', () => {
    const v = buildPairingView({ device: DEVICE, attempts: [], stuck: true })
    expect(v.stage).toBe('handoff')
    expect(v.requiresHandoff).toBe(true)
    expect(v.exits.some((e) => e.includes('人工'))).toBe(true)
  })

  it('无网络切离线引导，不判失败', () => {
    const v = buildPairingView({ device: DEVICE, attempts: [], offline: true })
    expect(v.stage).toBe('offline_guide')
    expect(v.failures).toBe(0)
    expect(v.checklist.length).toBeGreaterThan(0)
  })

  it('三步与自检完成后给就绪结论，未上报项只标未上报不填状态', () => {
    const v = buildPairingView({
      device: DEVICE,
      attempts: [
        { step: 'scan', ok: true },
        { step: 'connect', ok: true },
        { step: 'selfcheck', ok: true },
      ],
      selfCheck: { mask: true, tube: true, power: true, filter: true },
    })
    expect(v.stage).toBe('ready')
    expect(v.selfCheckConclusion).toContain('自检通过')
    expect(v.deviceNotReported).toEqual(['滤棉状态', '水箱状态'])
    const filter = v.deviceFacts.find((f) => f.label === '滤棉 / 水箱')
    expect(filter?.value).toContain('未上报')
    expect(filter?.value).not.toContain('正常')
  })

  it('运行时长缺失显示未上报，不显示 0', () => {
    const v = buildPairingView({
      device: { model: 'SIM-100', firmware: '1.4.2', runHours: null },
      attempts: [],
    })
    const run = v.deviceFacts.find((f) => f.label === '运行时长')
    expect(run?.value).toBe('未上报')
  })
})
