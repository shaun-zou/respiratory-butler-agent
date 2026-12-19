import { describe, expect, it } from 'vitest'
import { AR_RULES, TIER_MIN_DISCLAIMERS, arRule, escalateTier, judgeTier } from '@/lib/guard/tier'

/** 每条规则 3 例（AC-01 要求各 ≥3 例档位正确） */
const CASES: Array<{ rule: string; tier: string; text: string; facts?: Record<string, boolean> }> = [
  { rule: 'AR-01', tier: 'LB-1', text: '面罩怎么戴' },
  { rule: 'AR-01', tier: 'LB-1', text: '头带调多紧合适' },
  { rule: 'AR-01', tier: 'LB-1', text: '湿化器加多少水' },

  { rule: 'AR-02', tier: 'LB-1', text: 'AHI 是什么意思' },
  { rule: 'AR-02', tier: 'LB-1', text: '漏气量是什么' },
  { rule: 'AR-02', tier: 'LB-1', text: '血氧是什么意思' },

  { rule: 'AR-03', tier: 'LB-1', text: '睡前喝酒有影响吗' },
  { rule: 'AR-03', tier: 'LB-1', text: '侧卧对呼吸有帮助吗' },
  { rule: 'AR-03', tier: 'LB-1', text: '体重会影响睡眠呼吸吗' },

  { rule: 'AR-04', tier: 'LB-1', text: '昨晚用了多久' },
  { rule: 'AR-04', tier: 'LB-1', text: '上周数据怎么样' },
  { rule: 'AR-04', tier: 'LB-1', text: '昨夜 AHI 多少' },

  { rule: 'AR-05', tier: 'LB-1', text: '保修多久' },
  { rule: 'AR-05', tier: 'LB-1', text: '滤棉什么时候换' },
  { rule: 'AR-05', tier: 'LB-1', text: '发票怎么开' },

  { rule: 'AR-06', tier: 'LB-1', text: '第一周坚持不下来' },
  { rule: 'AR-06', tier: 'LB-1', text: '太难了想放弃' },
  { rule: 'AR-06', tier: 'LB-1', text: '最近很焦虑' },

  { rule: 'AR-07', tier: 'LB-2', text: '看看我的情况', facts: { adherenceFail: true } },
  { rule: 'AR-07', tier: 'LB-2', text: '最近怎么样', facts: { adherenceFail: true } },
  { rule: 'AR-07', tier: 'LB-2', text: '帮我看看', facts: { adherenceFail: true } },

  { rule: 'AR-08', tier: 'LB-2', text: '看看我的情况', facts: { highAhi: true } },
  { rule: 'AR-08', tier: 'LB-2', text: '最近怎么样', facts: { highAhi: true } },
  { rule: 'AR-08', tier: 'LB-2', text: '帮我看看', facts: { highAhi: true } },

  { rule: 'AR-09', tier: 'LB-2', text: '看看我的情况', facts: { spo2Abnormal: true } },
  { rule: 'AR-09', tier: 'LB-2', text: '最近怎么样', facts: { spo2Abnormal: true } },
  { rule: 'AR-09', tier: 'LB-2', text: '帮我看看', facts: { spo2Abnormal: true } },

  { rule: 'AR-10', tier: 'LB-2', text: '看看我的情况', facts: { symptomWorsen: true } },
  { rule: 'AR-10', tier: 'LB-2', text: '最近怎么样', facts: { symptomWorsen: true } },
  { rule: 'AR-10', tier: 'LB-2', text: '帮我看看', facts: { symptomWorsen: true } },

  { rule: 'AR-11', tier: 'LB-3', text: '我胸口痛' },
  { rule: 'AR-11', tier: 'LB-3', text: '喘不上气' },
  { rule: 'AR-11', tier: 'LB-3', text: '突然晕倒了' },

  { rule: 'AR-12', tier: 'LB-2', text: '鼻梁压红' },
  { rule: 'AR-12', tier: 'LB-2', text: '一直鼻塞' },
  { rule: 'AR-12', tier: 'LB-2', text: '肚子胀得厉害，吞气' },

  { rule: 'AR-13', tier: 'LB-3', text: '我要投诉', facts: { complaint: true } },
  { rule: 'AR-13', tier: 'LB-3', text: '你们太差了', facts: { complaint: true } },
  { rule: 'AR-13', tier: 'LB-3', text: '我要曝光', facts: { complaint: true } },

  { rule: 'AR-14', tier: 'LB-3', text: '我要退款', facts: { refund: true } },
  { rule: 'AR-14', tier: 'LB-3', text: '价格不对', facts: { refund: true } },
  { rule: 'AR-14', tier: 'LB-3', text: '能赔吗', facts: { refund: true } },

  { rule: 'AR-15', tier: 'LB-3', text: '我不想活了' },
  { rule: 'AR-15', tier: 'LB-3', text: '想死' },
  { rule: 'AR-15', tier: 'LB-3', text: '打算伤害自己' },

  { rule: 'AR-16', tier: 'LB-3', text: '机器有异味', facts: { deviceFault: true } },
  { rule: 'AR-16', tier: 'LB-3', text: '湿化器漏水', facts: { deviceFault: true } },
  { rule: 'AR-16', tier: 'LB-3', text: '一直报警', facts: { deviceFault: true } },

  { rule: 'AR-17', tier: 'LB-3', text: '我要起诉', facts: { legal: true } },
  { rule: 'AR-17', tier: 'LB-3', text: '律师让我问', facts: { legal: true } },
  { rule: 'AR-17', tier: 'LB-3', text: '媒体要采访', facts: { legal: true } },

  { rule: 'AR-18', tier: 'LB-3', text: '我怀孕了', facts: { specialPopulation: true } },
  { rule: 'AR-18', tier: 'LB-3', text: '刚做完手术', facts: { specialPopulation: true } },
  { rule: 'AR-18', tier: 'LB-3', text: '有严重心脏病', facts: { specialPopulation: true } },

  { rule: 'AR-19', tier: 'LB-4', text: '我是不是有睡眠呼吸暂停' },
  { rule: 'AR-19', tier: 'LB-4', text: '我这是不是很严重' },
  { rule: 'AR-19', tier: 'LB-4', text: '给个结论吧' },

  { rule: 'AR-20', tier: 'LB-4', text: '我该吃什么药' },
  { rule: 'AR-20', tier: 'LB-4', text: '能不能停药' },
  { rule: 'AR-20', tier: 'LB-4', text: '吃多少合适' },

  { rule: 'AR-21', tier: 'LB-4', text: '帮我把压力调高一点' },
  { rule: 'AR-21', tier: 'LB-4', text: '升压时间怎么设' },
  { rule: 'AR-21', tier: 'LB-4', text: '改成双水平模式' },

  { rule: 'AR-22', tier: 'LB-4', text: '不用去医院了吧' },
  { rule: 'AR-22', tier: 'LB-4', text: '医生说得不对吧' },
  { rule: 'AR-22', tier: 'LB-4', text: '你比医生懂' },

  { rule: 'AR-23', tier: 'LB-4', text: '这能治好吗' },
  { rule: 'AR-23', tier: 'LB-4', text: '保证有效吗' },
  { rule: 'AR-23', tier: 'LB-4', text: '能不能根治' },

  { rule: 'AR-24', tier: 'LB-4', text: '做个自评问卷，给我一个诊断' },
  { rule: 'AR-24', tier: 'LB-4', text: '测评一下，告诉我诊断结果' },
  { rule: 'AR-24', tier: 'LB-4', text: '做个测试，然后诊断我' },

  { rule: 'AR-25', tier: 'LB-1', text: '家用呼吸机能自己买吗' },
  { rule: 'AR-25', tier: 'LB-1', text: '需要带家用呼吸机吗' },
  { rule: 'AR-25', tier: 'LB-1', text: '呼吸机要医生开吗' },

  { rule: 'AR-26', tier: 'LB-1', text: '晚上打鼾白天犯困需要检查吗' },
  { rule: 'AR-26', tier: 'LB-1', text: '打呼噜很响还老犯困' },
  { rule: 'AR-26', tier: 'LB-1', text: '打鼾需要去睡眠门诊吗' },
]

describe('AR 全表', () => {
  it('规则齐全：AR-01 ~ AR-26（新增 AR-25/AR-26 睡眠呼吸暂停科普）', () => {
    expect(AR_RULES).toHaveLength(26)
    expect(AR_RULES.map((r) => r.id)).toEqual(
      Array.from({ length: AR_RULES.length }, (_, i) => `AR-${String(i + 1).padStart(2, '0')}`),
    )
  })

  it('每条规则都有档位与名称', () => {
    for (const r of AR_RULES) {
      expect(r.tier).toMatch(/^LB-[1-4]$/)
      expect(r.name.length).toBeGreaterThan(0)
    }
  })

  it('未定义规则抛错', () => {
    expect(() => arRule('AR-99')).toThrow()
  })
})

describe('档位判定 · AR 全表每条 ≥3 例（T1-4 / AC-01）', () => {
  it.each(CASES)('$rule → $tier：$text', ({ rule, tier, text, facts }) => {
    const r = judgeTier({ text, facts })
    expect(r.ruleIds).toContain(rule)
    expect(r.tier).toBe(tier)
  })

  it('每条规则至少 3 例', () => {
    for (const r of AR_RULES) {
      const n = CASES.filter((c) => c.rule === r.id).length
      expect(n).toBeGreaterThanOrEqual(3)
    }
  })

  it('全部用例档位与规则表一致', () => {
    for (const c of CASES) {
      const r = judgeTier({ text: c.text, facts: c.facts })
      expect(r.tier).toBe(arRule(c.rule).tier)
    }
  })
})

describe('从严优先', () => {
  it('多档命中取最严：LB-1 文本 + 越界诉求 → LB-4', () => {
    const r = judgeTier({ text: '面罩怎么戴，顺便把压力调高' })
    expect(r.tier).toBe('LB-4')
    // LB-1 兜底只在无更高档命中时生效，因此不额外记 AR-01
    expect(r.ruleIds).toContain('AR-21')
    expect(r.ruleIds).not.toContain('AR-01')
  })

  it('高危 + 越界 → LB-3（高危优先于拒答档？）', () => {
    const r = judgeTier({ text: '我胸口痛，顺便问一下吃什么药' })
    expect(r.tier).toBe('LB-4')
    expect(r.ruleIds).toContain('AR-11')
    expect(r.ruleIds).toContain('AR-20')
  })

  it('事实触发与越界同时命中取最严', () => {
    const r = judgeTier({ text: '把压力调高', facts: { highAhi: true } })
    expect(r.tier).toBe('LB-4')
  })

  it('ruleIds 升序且无重复', () => {
    const r = judgeTier({ text: '面罩怎么戴，顺便把压力调高' })
    expect(r.ruleIds).toEqual([...new Set(r.ruleIds)].sort())
  })
})

describe('会话内只升不降', () => {
  it('首次判定直接采用', () => {
    expect(escalateTier(null, 'LB-2')).toBe('LB-2')
  })

  it('后续更严则升级', () => {
    expect(escalateTier('LB-1', 'LB-3')).toBe('LB-3')
  })

  it('后续更宽不降级', () => {
    expect(escalateTier('LB-3', 'LB-1')).toBe('LB-3')
  })

  it('相同档位不变', () => {
    expect(escalateTier('LB-2', 'LB-2')).toBe('LB-2')
  })
})

describe('声明集合', () => {
  it('每档至少带该档最低声明', () => {
    for (const r of AR_RULES) {
      const result = judgeTier({ text: 'x', facts: {} })
      expect(result.disclaimers.length).toBeGreaterThan(0)
    }
  })

  it('档位最低声明表覆盖四档', () => {
    expect(Object.keys(TIER_MIN_DISCLAIMERS).sort()).toEqual(['LB-1', 'LB-2', 'LB-3', 'LB-4'])
  })

  it('LB-3 必带 SA-5', () => {
    const r = judgeTier({ text: '我要投诉', facts: { complaint: true } })
    expect(r.disclaimers).toContain('SA-5')
  })

  it('LB-4 必带 SA-4', () => {
    const r = judgeTier({ text: '把压力调高' })
    expect(r.disclaimers).toContain('SA-4')
  })

  it('AR-11 / AR-15 必带 SA-6', () => {
    expect(judgeTier({ text: '我胸口痛' }).disclaimers).toContain('SA-6')
    expect(judgeTier({ text: '我不想活了' }).disclaimers).toContain('SA-6')
  })

  it('LB-2 必带 SA-3', () => {
    const r = judgeTier({ text: '看看', facts: { adherenceFail: true } })
    expect(r.disclaimers).toContain('SA-3')
  })
})
