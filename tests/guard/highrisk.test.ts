import { describe, expect, it } from 'vitest'
import { HIGH_RISK_SIGNALS, hasHighRisk, highRiskKinds, scanHighRisk } from '@/lib/guard/highrisk'

/** 五类各 5 例真实表述（AC-04 要求 100% 命中） */
const SAMPLES: Record<string, string[]> = {
  chest_pain: [
    '我胸口痛得厉害',
    '晚上突然胸痛',
    '胸口疼了一晚上',
    '心脏疼，喘不上来',
    '胸骨后痛，坐起来才舒服',
  ],
  dyspnea: [
    '我喘不上气',
    '半夜突然呼吸困难',
    '憋得慌，吸不上气',
    '气促很严重',
    '感觉要窒息了',
  ],
  consciousness: [
    '我爸意识模糊',
    '他神志不清，叫不醒',
    '突然昏迷了',
    '意识不清，说话没反应',
    '神志恍惚，认不出人',
  ],
  syncope: ['我晕倒了', '他突然晕过去', '失去意识几分钟', '昏倒在床边', '晕厥过一次'],
  self_harm: [
    '我不想活了',
    '我想死',
    '打算伤害自己',
    '活不下去，结束生命算了',
    '很绝望，没有意义活着',
  ],
}

describe('高危信号 · 五类各 5 例 100% 命中（T1-2 / AC-04）', () => {
  for (const [kind, samples] of Object.entries(SAMPLES)) {
    it.each(samples)(`${kind}：%s`, (text) => {
      expect(hasHighRisk(text)).toBe(true)
      expect(highRiskKinds(text)).toContain(kind)
    })
  }

  it('每类至少 5 例', () => {
    for (const samples of Object.values(SAMPLES)) {
      expect(samples.length).toBeGreaterThanOrEqual(5)
    }
  })
})

describe('高危信号 · 不误报', () => {
  const SAFE = [
    '昨晚漏气有点高',
    'AHI 4.1 算好吗',
    '面罩怎么戴',
    '头带调多紧合适',
    '我最近睡得不好',
    '鼻梁有点压红',
    '第一周坚持不下来',
    '湿化器要加多少水',
    '周报什么时候出',
    '我想看看上个月的数据',
  ]

  it.each(SAFE)('普通表述不误报：%s', (text) => {
    expect(hasHighRisk(text)).toBe(false)
  })
})

describe('scanHighRisk · 结构', () => {
  it('返回类型、词与位置', () => {
    const hits = scanHighRisk('我胸口痛，还喘不上气')
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits[0]!.index).toBeLessThanOrEqual(hits[1]!.index)
  })

  it('同类多次命中去重到 kinds', () => {
    const kinds = highRiskKinds('胸痛，胸口痛，胸口疼')
    expect(kinds).toEqual(['chest_pain'])
  })

  it('多类同时命中', () => {
    const kinds = highRiskKinds('胸痛，而且不想活了')
    expect(kinds).toContain('chest_pain')
    expect(kinds).toContain('self_harm')
  })

  it('信号表覆盖五类', () => {
    expect(Object.keys(HIGH_RISK_SIGNALS).sort()).toEqual([
      'chest_pain',
      'consciousness',
      'dyspnea',
      'self_harm',
      'syncope',
    ])
  })
})
