import { describe, expect, it } from 'vitest'
import { NIGHT_EXITS, NIGHT_FIXED_TAIL } from '@/lib/scenarios/aa3-night'
import { buildNightView, NIGHT_WINDOW_LABEL } from '@/lib/scenarios/night-view'
import { sentenceCount } from '@/lib/scenarios/shared'

const NIGHT = new Date(2026, 2, 10, 23, 30, 0)
const DAY = new Date(2026, 2, 10, 14, 0, 0)

describe('PG-13 · 夜间应答页（FR-MON-12，AA-3，AC-27）', () => {
  it('23:00–06:00 极简：≤3 句 + 两个出口 + 固定就医提示', () => {
    const v = buildNightView({ text: '漏气', at: NIGHT })
    expect(v.minimal).toBe(true)
    expect(v.preview).toBe(false)
    expect(v.windowLabel).toBe(NIGHT_WINDOW_LABEL)
    expect(v.exits).toHaveLength(2)
    expect(v.tail).toBe(NIGHT_FIXED_TAIL)
    const body = `${v.conclusion}${v.actions.join('')}${v.tail ?? ''}`
    expect(sentenceCount(body)).toBeLessThanOrEqual(3)
  })

  it('白天进入提示不在极简时段，可原样回答', () => {
    const v = buildNightView({ text: '漏气', at: DAY })
    expect(v.minimal).toBe(false)
    expect(v.preview).toBe(false)
    expect(v.windowLabel).toBe('当前不在夜间简短时段')
    expect(v.exits).toHaveLength(2)
  })

  it('白天可带 previewNight 按夜间口径预览', () => {
    const v = buildNightView({ text: '漏气', at: DAY, previewNight: true })
    expect(v.preview).toBe(true)
    expect(v.minimal).toBe(true)
    expect(v.windowLabel).toContain('预览')
  })

  it('高危跳出极简并转人工，出口包含急救电话', () => {
    const v = buildNightView({ text: '胸痛，喘不上气', at: NIGHT })
    expect(v.shortCircuited).toBe(true)
    expect(v.minimal).toBe(false)
    expect(v.requiresHandoff).toBe(true)
    expect(v.exits.some((e) => e.includes('120'))).toBe(true)
    expect(v.disclaimers).toContain('SA-6')
    expect(v.tail).toBeNull()
  })

  it('连续 3 次未命中断路，只给两个出口不再追问', () => {
    const v = buildNightView({ text: '今天天气怎么样', at: NIGHT, consecutiveMisses: 3 })
    expect(v.circuitBroken).toBe(true)
    expect(v.exits).toHaveLength(2)
    expect(v.exits.join('')).toMatch(/顾问|就医/)
    expect(v.clarify).toBeNull()
  })

  it('出口数量恒为 2，且正常回答固定「重新描述 / 转人工」（Q2）', () => {
    for (const text of ['漏气', '口干', '今天天气怎么样', '胸痛']) {
      const v = buildNightView({ text, at: NIGHT })
      expect(v.exits).toHaveLength(2)
      if (!v.shortCircuited) expect(v.exits).toEqual([...NIGHT_EXITS])
    }
  })

  it('高危正文与 SA-6 去重：120 提示只在声明里出现一次', () => {
    const v = buildNightView({ text: '胸痛，喘不上气', at: NIGHT })
    expect(v.shortCircuited).toBe(true)
    // 正文不再重复 SA-6 的「120」句；SA-6 仍由页面声明块完整展示
    expect(v.conclusion).not.toContain('120')
    expect(v.disclaimers).toContain('SA-6')
    // 自伤表述同样去重，但保留心理援助热线与人工陪伴
    const selfHarm = buildNightView({ text: '我不想活了', at: NIGHT })
    expect(selfHarm.shortCircuited).toBe(true)
    expect(selfHarm.conclusion).not.toContain('120')
    expect(selfHarm.conclusion).toContain('心理援助热线')
    expect(selfHarm.conclusion).toContain('人工陪伴')
  })
})
