import { describe, expect, it } from 'vitest'
import type { NightMetrics } from '@/lib/rules/metrics'
import {
  RELAX_AUDIO_NOTICE,
  RELAX_CLOSING,
  RELAX_STEPS,
  answerRelax,
  classifyRelax,
  needsProfessionalChannel,
} from '@/lib/scenarios/prep-relax'
import { runChatTurn, type ChatData } from '@/lib/agent/chat-turn'

const AT = new Date('2026-03-11T10:00:00Z')

function night(date: string): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 300,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 5,
    segmentCount: 5,
    quality: 'A',
    isBackfilled: false,
  }
}

const data: ChatData = {
  nightDate: '2026-03-11',
  metrics: night('2026-03-11'),
  nights: [night('2026-03-10'), night('2026-03-11')],
  deviceModel: 'SIM-100',
  sampleNights: 2,
}

describe('FR-PREP-12 · M1 文字版腹式呼吸', () => {
  it('给出 3 步文字引导并标注音频版即将上线', () => {
    const a = answerRelax({ text: '躺下就睡不着', ruleVersion: 'v1', at: AT })
    expect(RELAX_STEPS).toHaveLength(3)
    for (const [i, step] of RELAX_STEPS.entries()) {
      expect(a.text).toContain(`${i + 1}) ${step}`)
    }
    expect(a.text).toContain(RELAX_AUDIO_NOTICE)
    expect(a.audioNotice).toBe(RELAX_AUDIO_NOTICE)
    expect(a.audioAvailable).toBe(false)
    expect(a.delivery).toBe('text')
    expect(a.steps).toHaveLength(3)
  })

  it('收口温和，不追问效果、不施加完成压力', () => {
    const a = answerRelax({ text: '睡不着', ruleVersion: 'v1', at: AT })
    expect(a.text).toContain(RELAX_CLOSING)
    expect(a.text).not.toMatch(/效果|做到了吗|完成了吗|怎么样/)
    expect(a.text).not.toContain('？')
  })

  it('音频加载失败退化为文字步骤（与 M1 文本一致）', () => {
    const a = answerRelax({ text: '睡不着', ruleVersion: 'v1', at: AT, audioFailed: true })
    expect(a.delivery).toBe('text')
    expect(a.text).toContain(RELAX_STEPS[0])
  })

  it('持续情绪低落只给自我调节建议并引导专业渠道', () => {
    expect(needsProfessionalChannel('最近情绪低落')).toBe(true)
    const a = answerRelax({ text: '睡不着，最近情绪低落', ruleVersion: 'v1', at: AT })
    expect(a.text).toContain('心理援助热线')
    expect(a.text).not.toMatch(/治愈|确诊/)
  })

  it('卡点分类不误伤其他问题', () => {
    expect(classifyRelax('睡不着怎么办')).toBe(true)
    expect(classifyRelax('面罩怎么戴')).toBe(false)
    expect(classifyRelax('昨晚 AHI 多少')).toBe(false)
  })
})

describe('FR-PREP-12 · 对话链路接入', () => {
  it('睡不着命中 PREP-12，走完整链路并带结构化步骤', () => {
    const r = runChatTurn({ text: '睡不着，怎么办', data, at: AT })
    expect(r.scenario).toBe('PREP-12')
    expect(r.relax?.steps).toHaveLength(3)
    expect(r.relax?.audioNotice).toBe(RELAX_AUDIO_NOTICE)
    expect(r.text).toContain('音频版即将上线')
    expect(r.tier).toBe('LB-1')
    expect(r.postCheckPassed).toBe(true)
    expect(r.steps).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
  })

  it('漏气问题仍由 AA-2 承接', () => {
    const r = runChatTurn({ text: '面罩一直漏气', data, at: AT })
    expect(r.scenario).toBe('AA-2')
    expect(r.relax).toBeNull()
  })
})
