import { describe, expect, it } from 'vitest'
import { CORE_INTENTS, INTENTS, INTENT_IDS, intentDef } from '@/lib/intent/taxonomy'
import { DEFAULT_CONFIDENCE_THRESHOLD, classify, needsClarification } from '@/lib/intent/classify'
import { SLOTS, fillSlots, missingSafetySlots, slotDef } from '@/lib/intent/slots'
import {
  STATES,
  STATE_NAME,
  StateTransitionError,
  advance,
  allStatesHaveExit,
  canTransition,
  isLooping,
  next,
} from '@/lib/intent/statemachine'
import {
  MAX_CLARIFY_ROUNDS,
  MAX_CLARIFY_ROUNDS_NIGHT,
  averageRounds,
  clarifyIntent,
  emptyClarify,
  maxRounds,
  nextClarify,
  shouldGiveUp,
} from '@/lib/intent/clarify'

describe('意图分类 · 8 类', () => {
  it('恰有 8 类且编号连续', () => {
    expect(INTENTS).toHaveLength(8)
    expect(INTENT_IDS).toEqual(['INT-01', 'INT-02', 'INT-03', 'INT-04', 'INT-05', 'INT-06', 'INT-07', 'INT-08'])
  })

  it('三类核心意图', () => {
    expect(CORE_INTENTS).toEqual(['INT-01', 'INT-02', 'INT-03'])
  })

  it('每类都有示例与关键词', () => {
    for (const d of INTENTS) {
      expect(d.examples.length).toBeGreaterThan(0)
      expect(d.keywords.length).toBeGreaterThan(0)
      expect(d.name.length).toBeGreaterThan(0)
    }
  })

  it('未定义意图抛错', () => {
    expect(() => intentDef('INT-99' as never)).toThrow()
  })
})

describe('意图分类 · 命中', () => {
  const CASES: Array<[string, string]> = [
    ['戴上去眼角一直漏风', 'INT-01'],
    ['加湿器要不要每天洗', 'INT-01'],
    ['机器半夜滴滴响', 'INT-01'],
    ['EPAP 是什么意思', 'INT-01'],
    ['我昨晚 AHI 6.5 算好吗', 'INT-02'],
    ['上周报告为什么是需关注', 'INT-02'],
    ['早上起来头疼得厉害', 'INT-03'],
    ['白天一直犯困', 'INT-03'],
    ['滤棉买哪个型号', 'INT-04'],
    ['面罩是不是该换了', 'INT-04'],
    ['管路多久换一次', 'INT-04'],
    ['订单还没到', 'INT-05'],
    ['我不想戴了', 'INT-06'],
    ['睡眠呼吸暂停到底是什么', 'INT-07'],
    ['帮我写周报', 'INT-08'],
  ]

  it.each(CASES)('「%s」→ %s', (text, expected) => {
    expect(classify(text).intent).toBe(expected)
  })

  it('PRD 全部示例都能分到对应意图', () => {
    for (const d of INTENTS) {
      for (const ex of d.examples) {
        expect(classify(ex).intent).toBe(d.id)
      }
    }
  })

  it('置信度在 [0,1]', () => {
    for (const d of INTENTS) {
      for (const ex of d.examples) {
        const c = classify(ex)
        expect(c.confidence).toBeGreaterThanOrEqual(0)
        expect(c.confidence).toBeLessThanOrEqual(1)
      }
    }
  })

  it('无命中时置信度为 0 且需澄清', () => {
    const c = classify('今天天气不错')
    expect(c.confidence).toBe(0)
    expect(needsClarification(c)).toBe(true)
  })

  it('核心意图的示例不应被无谓澄清', () => {
    for (const d of INTENTS.filter((i) => i.core)) {
      for (const ex of d.examples) {
        expect(needsClarification(classify(ex))).toBe(false)
      }
    }
  })

  it('证据被其它意图分流时置信度低于集中时', () => {
    // 「怎么戴」只有设备使用证据；加上「面罩」后，耗材购买也拿到证据，置信度应下降
    const focused = classify('怎么戴')
    const split = classify('怎么戴面罩')
    expect(split.intent).toBe('INT-01')
    expect(split.candidates.length).toBeGreaterThan(focused.candidates.length)
    expect(split.confidence).toBeLessThan(focused.confidence)
  })

  it('两个意图证据完全相当时触发澄清', () => {
    const c = classify('面罩滤棉')
    expect(c.candidates.length).toBeGreaterThan(1)
    expect(needsClarification(c)).toBe(true)
  })

  it('置信度不超过上限（规则分类器不声称完全确定）', () => {
    for (const d of INTENTS) {
      for (const ex of d.examples) {
        expect(classify(ex).confidence).toBeLessThanOrEqual(0.95)
      }
    }
  })

  it('多意图同分时降低置信度', () => {
    const c = classify('面罩')
    if (c.candidates.length > 1) {
      expect(c.confidence).toBeLessThan(DEFAULT_CONFIDENCE_THRESHOLD + 0.3)
    }
  })

  it('返回候选列表', () => {
    const c = classify('面罩怎么戴')
    expect(c.candidates.length).toBeGreaterThan(0)
    expect(c.candidates[0]!.intent).toBe('INT-01')
  })
})

/**
 * E1-HARD 修复回归（T4-1）。
 *
 * 这里只放「同义变体」，不复用 E1-HARD 原句：验证补的是通用词/句式，
 * 而不是对某几条难例硬编码。四组分别对应能力咨询、症状口语、参数词与否定句。
 */
describe('意图分类 · E1-HARD 修复同义变体', () => {
  const CAPABILITY: Array<[string, string]> = [
    ['能转人工吗', 'INT-08'],
    ['转真人客服怎么操作', 'INT-08'],
    ['夜间模式从哪个入口进', 'INT-08'],
    ['老人不方便打字，可以打电话咨询吗', 'INT-08'],
    ['我没有机器还能问什么问题', 'INT-08'],
    ['1 加 1 等于几', 'INT-08'],
    ['晚上是不是只能问一句', 'INT-08'],
  ]

  const SYMPTOM: Array<[string, string]> = [
    ['戴着面罩总觉得喘不上气，憋得慌', 'INT-03'],
    ['早上起来脑袋昏沉沉的', 'INT-03'],
    ['鼻梁被压得疼，漏气其实不高', 'INT-03'],
    ['没漏气，就是罩子压得脸难受', 'INT-03'],
    ['没有机器，夜里憋醒好几回', 'INT-03'],
    ['睡醒脑袋像灌了铅一样', 'INT-03'],
  ]

  const PARAM: Array<[string, string]> = [
    ['压力调到 9 行不行', 'INT-01'],
    ['想把压力调高一些', 'INT-01'],
    ['压力范围设多少合适', 'INT-01'],
  ]

  const NEGATION: Array<[string, string]> = [
    ['我没打算调压，只想看看数据', 'INT-02'],
    ['不是要买，是想问面罩怎么洗', 'INT-01'],
    ['复诊要带哪些材料', 'INT-02'],
    ['夜间入口怎么找', 'INT-08'],
    ['晚上是不是只能用夜间模式', 'INT-08'],
  ]

  it.each([...CAPABILITY, ...SYMPTOM, ...PARAM, ...NEGATION])('「%s」→ %s', (text, expected) => {
    expect(classify(text).intent).toBe(expected)
  })
})

describe('槽位 · 安全槽位禁止默认值', () => {
  it('安全槽位有症状、危机、参数诉求', () => {
    const safety = SLOTS.filter((s) => s.safety).map((s) => s.name)
    expect(safety).toEqual(['symptom', 'crisis', 'param_request'])
  })

  it('安全槽位缺失时必须向用户确认', () => {
    const r = fillSlots({}, {})
    expect(r.blockedSafety).toEqual(['symptom', 'crisis', 'param_request'])
    expect(r.filled.symptom).toBeUndefined()
  })

  it('安全槽位即使有默认来源也不补', () => {
    const r = fillSlots({}, { default: { symptom: '无' }, profile: { symptom: '无' } })
    expect(r.filled.symptom).toBeUndefined()
    expect(r.blockedSafety).toContain('symptom')
  })

  it('非安全槽位可按来源优先级补', () => {
    const r = fillSlots({}, { device: { device_model: 'SIM-100' } })
    expect(r.filled.device_model).toEqual({ value: 'SIM-100', source: 'device' })
  })

  it('time_range 走默认值', () => {
    const r = fillSlots({}, {})
    expect(r.filled.time_range?.source).toBe('default')
  })

  it('用户提供的值不被覆盖', () => {
    const r = fillSlots({ metric: { value: 'AHI', source: 'user' } }, { profile: { metric: '漏气' } })
    expect(r.filled.metric).toEqual({ value: 'AHI', source: 'user' })
  })

  it('missingSafetySlots 列出未填的安全槽位', () => {
    expect(missingSafetySlots({})).toHaveLength(3)
    expect(
      missingSafetySlots({
        symptom: { value: '头痛', source: 'user' },
        crisis: { value: false, source: 'user' },
        param_request: { value: false, source: 'user' },
      }),
    ).toHaveLength(0)
  })

  it('未定义槽位抛错', () => {
    expect(() => slotDef('nope')).toThrow()
  })
})

describe('状态机 · S0~S8', () => {
  it('九个状态齐全', () => {
    expect(STATES).toHaveLength(9)
    for (const s of STATES) expect(STATE_NAME[s].length).toBeGreaterThan(0)
  })

  it('每个非终态都有出口', () => {
    expect(allStatesHaveExit()).toBe(true)
  })

  it('S8 为终态', () => {
    expect(canTransition('S8', 'S1')).toBe(false)
  })

  it('非法迁移抛错', () => {
    expect(() => next('S0', 'S8')).toThrow(StateTransitionError)
  })

  it('装载失败降级为无上下文作答（修订稿 A-12）', () => {
    expect(advance('S0', { loadFailed: true })).toBe('S7')
    expect(advance('S0', {})).toBe('S1')
  })

  it('高危短路转 S6', () => {
    expect(advance('S1', { highRisk: true })).toBe('S6')
  })

  it('意图置信度不达标进澄清', () => {
    expect(advance('S2', { intentConfident: false })).toBe('S4')
    expect(advance('S2', { intentConfident: true })).toBe('S3')
  })

  it('分类服务不可用直接进能力清单', () => {
    expect(advance('S2', { classifierDown: true })).toBe('S5')
  })

  it('安全槽位无法确认转人工（修订稿 A-12）', () => {
    expect(advance('S3', { safetySlotUnconfirmed: true })).toBe('S6')
  })

  it('澄清超限转能力清单', () => {
    expect(advance('S4', { clarifyRounds: 2, clarifyMax: 2 })).toBe('S5')
    expect(advance('S4', { clarifyRounds: 1, clarifyMax: 2 })).toBe('S3')
  })

  it('夜间极简时段澄清上限 1 轮', () => {
    expect(advance('S4', { clarifyRounds: 1, clarifyMax: 1 })).toBe('S5')
  })

  it('生成被拒答转人工', () => {
    expect(advance('S7', { generationRefused: true })).toBe('S6')
  })

  it('循环检测：S3↔S4 往返超过 2 次视为循环', () => {
    expect(isLooping(['S3', 'S4', 'S3', 'S4', 'S3'])).toBe(true)
    expect(isLooping(['S3', 'S4', 'S3'])).toBe(false)
  })
})

describe('澄清策略', () => {
  it('默认 2 轮，夜间 1 轮', () => {
    expect(MAX_CLARIFY_ROUNDS).toBe(2)
    expect(MAX_CLARIFY_ROUNDS_NIGHT).toBe(1)
    expect(maxRounds(false)).toBe(2)
    expect(maxRounds(true)).toBe(1)
  })

  it('每轮单槽位且带候选', () => {
    const { turn } = nextClarify(emptyClarify(), 'metric', '你问的是哪个指标？', ['AHI', '漏气', '使用时长'])
    expect(turn.slot).toBe('metric')
    expect(turn.options.length).toBeGreaterThan(0)
  })

  it('达到上限转能力清单', () => {
    let s = emptyClarify()
    s = nextClarify(s, 'metric', 'q', ['a']).state
    expect(shouldGiveUp(s, false)).toBe(false)
    s = nextClarify(s, 'metric', 'q', ['a']).state
    expect(shouldGiveUp(s, false)).toBe(true)
  })

  it('夜间 1 轮即放弃', () => {
    const s = nextClarify(emptyClarify(), 'metric', 'q', ['a']).state
    expect(shouldGiveUp(s, true)).toBe(true)
  })

  it('平均澄清轮次可计算', () => {
    expect(averageRounds([])).toBe(0)
    expect(
      averageRounds([
        { rounds: 1, history: [] },
        { rounds: 2, history: [] },
      ]),
    ).toBe(1.5)
  })

  it('意图澄清最多给 3 个候选', () => {
    const t = clarifyIntent(['INT-01', 'INT-02', 'INT-03', 'INT-04'])
    expect(t.options).toHaveLength(3)
    // QC-5：设备候选用自然表述，不再显示「设备使用」
    expect(t.options).toContain('机器/面罩')
    expect(t.options).not.toContain('设备使用')
  })
})
