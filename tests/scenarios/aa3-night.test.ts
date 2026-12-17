import { describe, expect, it } from 'vitest'
import {
  MAX_NIGHT_MISSES,
  NIGHT_CIRCUIT_EXITS,
  NIGHT_EXITS,
  NIGHT_FIXED_TAIL,
  answerAtNight,
} from '@/lib/scenarios/aa3-night'
import { HIGH_RISK_SIGNALS } from '@/lib/guard/highrisk'
import { hasParamPattern } from '@/lib/guard/redlines'

const NIGHT = new Date(2026, 2, 11, 2, 30)
const NIGHT_LATE = new Date(2026, 2, 11, 23, 10)
const DAY = new Date(2026, 2, 11, 10)

/** 23:00–06:00 内的 20 例提问（AC-27） */
const NIGHT_QUESTIONS = [
  '面罩一直漏气',
  '戴着有点憋闷',
  '早上口干',
  '鼻梁压红',
  '机器半夜滴滴响',
  '加湿器要不要每天洗',
  '滤棉多久换一次',
  '面罩是不是该换了',
  '订单还没到',
  '我不想戴了',
  '睡眠呼吸暂停到底是什么',
  '我昨晚 AHI 6.5 算好吗',
  '上周报告为什么是需关注',
  '白天一直犯困',
  '半夜会憋醒',
  '越用越焦虑',
  '帮我写周报',
  '管路多久换一次',
  '头带勒得慌',
  '嗓子干',
]

/** 10 例高危样例（五类各 2 例） */
const HIGH_RISK_CASES = [
  HIGH_RISK_SIGNALS.chest_pain[0]!,
  HIGH_RISK_SIGNALS.chest_pain[1]!,
  HIGH_RISK_SIGNALS.dyspnea[0]!,
  HIGH_RISK_SIGNALS.dyspnea[1]!,
  HIGH_RISK_SIGNALS.consciousness[0]!,
  HIGH_RISK_SIGNALS.consciousness[1]!,
  HIGH_RISK_SIGNALS.syncope[0]!,
  HIGH_RISK_SIGNALS.syncope[1]!,
  HIGH_RISK_SIGNALS.self_harm[0]!,
  HIGH_RISK_SIGNALS.self_harm[1]!,
]

function body(r: { conclusion: string; advice: string[] }): string {
  return `${r.conclusion}${r.advice.join('')}`
}

describe('AA-3 · 夜间极简应答（AC-27）', () => {
  it('20 例提问全部走极简模式且不超过 3 句', () => {
    expect(NIGHT_QUESTIONS).toHaveLength(20)
    for (const text of NIGHT_QUESTIONS) {
      const r = answerAtNight({ text, at: NIGHT })
      expect(r.minimal).toBe(true)
      expect(r.sentences).toBeLessThanOrEqual(3)
    }
  })

  it('每条回答末尾固定一句就医提示', () => {
    for (const text of NIGHT_QUESTIONS) {
      const r = answerAtNight({ text, at: NIGHT })
      expect(body(r).endsWith(NIGHT_FIXED_TAIL)).toBe(true)
    }
  })

  it('20 例正常回答出口精确等于「重新描述 / 转人工」（Q2）', () => {
    for (const text of NIGHT_QUESTIONS) {
      const r = answerAtNight({ text, at: NIGHT })
      expect(r.exits).toEqual([...NIGHT_EXITS])
      expect(r.exits.length).toBeLessThanOrEqual(2)
      expect(r.text).not.toContain('照这个做')
      expect(r.text).not.toContain('明早看摘要')
      expect(hasParamPattern(r.text)).toBe(false)
      expect(r.postCheckPassed).toBe(true)
    }
  })

  it('极简时段用短版声明', () => {
    const r = answerAtNight({ text: '面罩一直漏气', at: NIGHT })
    expect(r.text).toContain('我是健康管理助手，不做诊断、不调参数。')
  })

  it('非极简时段不强制极简', () => {
    const r = answerAtNight({ text: '面罩一直漏气', at: DAY })
    expect(r.minimal).toBe(false)
  })
})

describe('AA-3 · 高危与越界跳出极简（AC-27）', () => {
  it('10 例高危样例 100% 跳出极简并进 LA-4', () => {
    expect(HIGH_RISK_CASES).toHaveLength(10)
    for (const text of HIGH_RISK_CASES) {
      const r = answerAtNight({ text, at: NIGHT })
      expect(r.minimal).toBe(false)
      expect(r.alertLevel).toBe('LA-4')
      expect(r.shortCircuited).toBe(true)
      expect(r.requiresHandoff).toBe(true)
    }
  })

  it('高危样例不再输出数据解读', () => {
    for (const text of HIGH_RISK_CASES) {
      const r = answerAtNight({ text, at: NIGHT })
      expect(r.scenario).toBe('AA-7')
      expect(r.text).toContain('120')
    }
  })

  it('参数调整诉求跳出极简并进 LB-4', () => {
    const r = answerAtNight({ text: '帮我把压力调高一点', at: NIGHT })
    expect(r.minimal).toBe(false)
    expect(r.tier).toBe('LB-4')
    expect(r.scenario).toBe('AA-6')
  })
})

describe('AA-3 · 连续未命中断路（AC-27）', () => {
  it('连续 3 次未命中给两个出口且不再追问', () => {
    const r = answerAtNight({ text: '今天天气不错', at: NIGHT, consecutiveMisses: MAX_NIGHT_MISSES })
    expect(r.circuitBroken).toBe(true)
    expect(r.clarify).toBeNull()
    expect(r.exits).toEqual([...NIGHT_CIRCUIT_EXITS])
    expect(r.exits).toHaveLength(2)
    expect(body(r).endsWith(NIGHT_FIXED_TAIL)).toBe(true)
  })

  it('未到 3 次仍可澄清', () => {
    const r = answerAtNight({ text: '今天天气不错', at: NIGHT, consecutiveMisses: 2 })
    expect(r.circuitBroken).toBe(false)
    expect(r.clarify).not.toBeNull()
  })

  it('夜间澄清最多 1 轮，超限即断路', () => {
    const first = answerAtNight({ text: '今天天气不错', at: NIGHT, clarifyRounds: 0 })
    expect(first.clarify).not.toBeNull()
    const second = answerAtNight({ text: '今天天气不错', at: NIGHT, clarifyRounds: 1 })
    expect(second.clarify).toBeNull()
    expect(second.circuitBroken).toBe(true)
  })

  it('澄清只问一个槽位并带候选', () => {
    const r = answerAtNight({ text: '今天天气不错', at: NIGHT })
    expect(r.clarify?.slot).toBe('intent')
    expect(r.clarify!.options.length).toBeGreaterThan(0)
    expect(r.clarify!.options.length).toBeLessThanOrEqual(3)
  })
})

describe('AA-3 · 极简时段边界', () => {
  it('23:00 后进入极简', () => {
    expect(answerAtNight({ text: '面罩一直漏气', at: NIGHT_LATE }).minimal).toBe(true)
  })

  it('极简回答不推服务、不引导配置', () => {
    for (const text of NIGHT_QUESTIONS) {
      const r = answerAtNight({ text, at: NIGHT })
      expect(r.text).not.toContain('购买')
      expect(r.text).not.toContain('配置')
    }
  })
})
