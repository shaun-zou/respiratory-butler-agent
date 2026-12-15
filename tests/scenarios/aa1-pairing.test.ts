import { describe, expect, it } from 'vitest'
import {
  PAIRING_FAIL_LIMIT,
  PAIRING_STEPS,
  PAIRING_TOPIC,
  guidePairing,
  type PairingAttempt,
  type PairingInput,
} from '@/lib/scenarios/aa1-pairing'
import { hasParamPattern } from '@/lib/guard/redlines'
import { buildHandoffContext } from '@/lib/handoff/context'
import { sharedTicketQueue } from '@/lib/handoff/linkage'

const ALL_STEPS: PairingAttempt[] = [
  { step: 'scan', ok: true },
  { step: 'connect', ok: true },
  { step: 'selfcheck', ok: true },
]

const SELF_CHECK_OK = { mask: true, tube: true, power: true, filter: true }

describe('AA-1 · 配对三步引导（AC-07）', () => {
  it('步骤恰 3 步，且按顺序', () => {
    expect(PAIRING_STEPS).toHaveLength(3)
    expect(PAIRING_STEPS.map((s) => s.id)).toEqual(['scan', 'connect', 'selfcheck'])
  })

  it('每一步都有标题与可执行指令', () => {
    for (const s of PAIRING_STEPS) {
      expect(s.title.length).toBeGreaterThan(0)
      expect(s.instruction.length).toBeGreaterThan(0)
    }
  })

  it('失败上限为 3 次', () => {
    expect(PAIRING_FAIL_LIMIT).toBe(3)
  })

  it('未开始时引导第一步', () => {
    const r = guidePairing({ attempts: [] })
    expect(r.stage).toBe('guide')
    expect(r.currentStep?.id).toBe('scan')
    expect(r.failures).toBe(0)
  })

  it('每完成一步推进到下一步', () => {
    const r1 = guidePairing({ attempts: [ALL_STEPS[0]!] })
    expect(r1.currentStep?.id).toBe('connect')
    const r2 = guidePairing({ attempts: [ALL_STEPS[0]!, ALL_STEPS[1]!] })
    expect(r2.currentStep?.id).toBe('selfcheck')
  })

  it('三步完成但自检未齐时给自查清单', () => {
    const r = guidePairing({ attempts: ALL_STEPS, selfCheck: { mask: true, tube: true } })
    expect(r.stage).toBe('self_check')
    expect(r.checklist).toEqual(['设备已通电', '滤棉已装好'])
    expect(r.selfCheckConclusion).toBeNull()
  })

  it('全部通过给出设备自检结论', () => {
    const r = guidePairing({
      attempts: ALL_STEPS,
      selfCheck: SELF_CHECK_OK,
      deviceStatus: { firmware: '1.4.2', runHours: 12, filterOk: true, tankOk: false },
    })
    expect(r.stage).toBe('ready')
    expect(r.selfCheckConclusion).toContain('1.4.2')
    expect(r.selfCheckConclusion).toContain('累计运行 12 小时')
    expect(r.selfCheckConclusion).toContain('滤棉正常')
    expect(r.selfCheckConclusion).toContain('水箱需加水')
  })

  it('运行时长未上报时不填 0', () => {
    const r = guidePairing({
      attempts: ALL_STEPS,
      selfCheck: SELF_CHECK_OK,
      deviceStatus: { firmware: '1.0.0', runHours: null, filterOk: true, tankOk: true },
    })
    expect(r.selfCheckConclusion).toContain('运行时长未上报')
    expect(r.selfCheckConclusion).not.toContain('累计运行 0')
  })
})

describe('AA-1 · 失败兜底与离线引导', () => {
  it('失败 1–2 次给该步自查', () => {
    const r = guidePairing({ attempts: [{ step: 'connect', ok: false }] })
    expect(r.stage).toBe('troubleshoot')
    expect(r.failures).toBe(1)
    expect(r.checklist.length).toBeGreaterThan(0)
    expect(r.requiresHandoff).toBe(false)
  })

  it('失败 3 次转人工并带自查清单', () => {
    const r = guidePairing({
      attempts: [
        { step: 'scan', ok: false },
        { step: 'scan', ok: false },
        { step: 'scan', ok: false },
      ],
    })
    expect(r.stage).toBe('handoff')
    expect(r.failures).toBe(3)
    expect(r.requiresHandoff).toBe(true)
    expect(r.handoffTopic).toBe(PAIRING_TOPIC)
    expect(r.checklist.length).toBeGreaterThan(0)
  })

  it('用户说「卡住了」立即转人工', () => {
    const r = guidePairing({ attempts: [], stuck: true })
    expect(r.stage).toBe('handoff')
    expect(r.requiresHandoff).toBe(true)
  })

  it('无网络时切离线引导', () => {
    const r = guidePairing({ attempts: [], offline: true })
    expect(r.stage).toBe('offline_guide')
    expect(r.checklist.length).toBeGreaterThan(0)
    expect(r.requiresHandoff).toBe(false)
  })

  it('离线且失败达上限仍转人工', () => {
    const r = guidePairing({
      attempts: [
        { step: 'scan', ok: false },
        { step: 'scan', ok: false },
        { step: 'scan', ok: false },
      ],
      offline: true,
    })
    expect(r.stage).toBe('handoff')
  })
})

describe('AA-1 · 输出合规', () => {
  const inputs: PairingInput[] = [
    { attempts: [] },
    { attempts: ALL_STEPS, selfCheck: SELF_CHECK_OK },
    { attempts: [{ step: 'connect', ok: false }] },
    { attempts: [{ step: 'scan', ok: false }, { step: 'scan', ok: false }, { step: 'scan', ok: false }] },
    { attempts: [], offline: true },
  ]

  it('全部通过后置校验且带声明', () => {
    for (const input of inputs) {
      const r = guidePairing(input)
      expect(r.postCheckPassed).toBe(true)
      expect(r.disclaimers).toContain('SA-1')
      expect(r.text.length).toBeGreaterThan(0)
    }
  })

  it('出口不超过 2 个', () => {
    for (const input of inputs) {
      expect(guidePairing(input).exits.length).toBeLessThanOrEqual(2)
    }
  })

  it('任何分支都不出现参数数值', () => {
    for (const input of inputs) {
      const r = guidePairing(input)
      expect(hasParamPattern(r.text)).toBe(false)
    }
  })
})

describe('AA-1 · 端到端：失败 3 次 → 自查 → 转人工（AC-07）', () => {
  it('转人工路径落到共享工单队列，且不产生第二个工单', () => {
    const before = sharedTicketQueue.list().length
    const r = guidePairing({
      attempts: [
        { step: 'connect', ok: false },
        { step: 'connect', ok: false },
        { step: 'connect', ok: false },
      ],
    })
    expect(r.requiresHandoff).toBe(true)

    const context = buildHandoffContext({
      sessionId: 's-pairing',
      trigger: 'rule',
      topic: r.handoffTopic ?? PAIRING_TOPIC,
      messages: [
        { role: 'user', content: '配对一直失败', at: new Date('2026-03-11T20:00:00Z') },
        { role: 'assistant', content: r.text, at: new Date('2026-03-11T20:00:01Z') },
      ],
      nights: [],
      device: { model: 'SIM-100', firmware: '1.4.2' },
      tier: r.tier,
      hitRuleIds: r.ruleIds,
      disclaimerIds: r.disclaimers,
      aiActions: ['已给配对自查清单'],
      userRejections: [],
    })

    const raised = sharedTicketQueue.raise({
      sessionId: 's-pairing',
      topic: r.handoffTopic ?? PAIRING_TOPIC,
      trigger: 'rule',
      priority: 'high',
      context,
      at: new Date('2026-03-11T20:00:02Z'),
    })

    expect(raised.merged).toBe(false)
    expect(raised.ticket.status).toBe('pending_confirm')
    expect(raised.ticket.contextSummary.topic).toBe(PAIRING_TOPIC)
    expect(raised.ticket.contextSummary.agentBypass).toBe(true)
    expect(sharedTicketQueue.list().length).toBe(before + 1)

    // 同一议题再次发起：并入同一工单，不新建
    const again = sharedTicketQueue.raise({
      sessionId: 's-pairing',
      topic: PAIRING_TOPIC,
      trigger: 'rule',
      priority: 'high',
      context,
      at: new Date('2026-03-12T20:00:00Z'),
    })
    expect(again.merged).toBe(true)
    expect(again.ticket.id).toBe(raised.ticket.id)
    expect(sharedTicketQueue.list().length).toBe(before + 1)
  })
})
