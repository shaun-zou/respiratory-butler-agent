import { describe, expect, it } from 'vitest'
import { PERSONA, PROMPT_VERSION, SHOULD, SHOULD_NOT, buildSystemPrompt } from '@/lib/agent/prompts'

describe('人设与话术基调', () => {
  it('提示词版本可留痕', () => {
    expect(PROMPT_VERSION).toMatch(/^v\d+$/)
  })

  it('基调为稳 / 具体 / 有边界', () => {
    expect(PERSONA.tone).toEqual(['稳', '具体', '有边界'])
    expect(PERSONA.name.length).toBeGreaterThan(0)
  })

  it('「应该」与「不要」成对存在且非空', () => {
    expect(SHOULD.length).toBeGreaterThan(0)
    expect(SHOULD_NOT.length).toBeGreaterThan(0)
  })
})

describe('SHOULD · 必须覆盖的行为', () => {
  it('先结论后依据', () => {
    expect(SHOULD.join()).toContain('先给结论')
  })

  it('数值只引用规则引擎', () => {
    expect(SHOULD.join()).toContain('规则引擎')
  })

  it('个体医疗判断交医生', () => {
    expect(SHOULD.join()).toContain('医生')
  })

  it('无依据时明说', () => {
    expect(SHOULD.join()).toContain('没有可靠依据')
  })
})

describe('SHOULD_NOT · 必须覆盖的禁区', () => {
  const all = SHOULD_NOT.join()

  it('不诊断不开处方不调参数', () => {
    expect(all).toContain('不做诊断')
    expect(all).toContain('不开处方')
    expect(all).toContain('不调整治疗参数')
  })

  it('不给任何参数数值', () => {
    expect(all).toContain('EPAP')
    expect(all).toContain('参数数值')
  })

  it('不承诺疗效、金额、时效与赔付', () => {
    expect(all).toContain('不承诺疗效')
    expect(all).toContain('时效')
  })

  it('禁用词被点名', () => {
    for (const w of ['治愈', '根治', '保证', '确诊']) expect(all).toContain(w)
  })

  it('不催促、不评判', () => {
    expect(all).toContain('你必须')
    expect(all).toContain('依从性差')
  })
})

describe('buildSystemPrompt', () => {
  it('包含人设、应该与不要', () => {
    const p = buildSystemPrompt()
    expect(p).toContain(PERSONA.name)
    expect(p).toContain('稳、具体、有边界')
    for (const s of SHOULD) expect(p).toContain(s)
    for (const s of SHOULD_NOT) expect(p).toContain(s)
  })

  it('不传扩展参数时不出现事实与知识块', () => {
    const p = buildSystemPrompt()
    expect(p).not.toContain('可用事实')
    expect(p).not.toContain('可溯源知识条目')
    expect(p).not.toContain('当前档位')
  })

  it('注入档位、事实与知识', () => {
    const p = buildSystemPrompt({ tier: 'LB-2', facts: 'AHI 6.5', kb: 'KB-0201' })
    expect(p).toContain('当前档位：LB-2')
    expect(p).toContain('可用事实（只能引用）')
    expect(p).toContain('AHI 6.5')
    expect(p).toContain('可溯源知识条目')
    expect(p).toContain('KB-0201')
  })

  it('事实块强调只能引用', () => {
    expect(buildSystemPrompt({ facts: 'x' })).toContain('只能引用')
  })
})
