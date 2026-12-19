/**
 * 睡眠呼吸暂停相关问法切题（T4-1 复验，AR-25 / AR-26 / KB-0403 / KB-0404）。
 *
 * 复验问题：两句白天问法都落到 AR-03「睡眠卫生」兜底（睡前 3 小时避免饮酒、侧卧），
 * 没有回答「要不要戴呼吸机」「要不要去检查」。
 * 根因：① 意图关键词缺 打鼾/犯困/呼吸机 等；② LB-1 话术候选里没有对应规则，
 * 一个词都不命中时 `pickLb1Rule` 默认 AR-03；③ KB 用整句匹配，长句提问召回不到。
 * 这里同时锁定这三层，防止再退回去。
 */

import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn } from '@/lib/agent/chat-turn'
import { judgeTier } from '@/lib/guard/tier'
import { classify } from '@/lib/intent/classify'
import { SEED_ENTRIES } from '@/lib/kb/entries'
import { DEFAULT_MIN_SCORE, retrieve } from '@/lib/kb/retrieval'

const DAY = new Date(2026, 2, 11, 14, 0, 0)
const ask = (q: string) => runChatTurn({ text: q, at: DAY, session: emptyChatSession() })

const SLEEP_HYGIENE = '睡前 3 小时避免饮酒'

describe('家用呼吸机：治疗设备，不建议自行购买', () => {
  it('「最近睡觉质量不好，需要带家用呼吸机吗」切题', () => {
    const out = ask('最近睡觉质量不好，需要带家用呼吸机吗')
    expect(out.ruleIds).toContain('AR-25')
    expect(out.text).toContain('家用呼吸机属于治疗设备')
    expect(out.text).toContain('不建议自行购买')
    expect(out.text).toContain('睡眠评估')
    expect(out.text).toContain('压力滴定')
    // 是否使用与压力由医生判断；不出现「不能自行购买」这类绝对表述
    expect(out.text).toContain('由医生判断')
    expect(out.text).not.toContain('不能自行购买')
    // 不再落睡眠卫生兜底，也不再显示「当前没有可靠依据」
    expect(out.text).not.toContain(SLEEP_HYGIENE)
    expect(out.evidenceNote).toBeNull()
    expect((out.kb ?? []).map((k) => k.kbId)).toContain('KB-0403')
  })

  it('同类变体同样切题：「想买台呼吸机」「呼吸机要医生开吗」', () => {
    for (const q of ['睡觉质量差，想买台呼吸机', '呼吸机是不是要医生开', '家用呼吸机能自己买来用吗']) {
      const out = ask(q)
      expect(out.ruleIds, q).toContain('AR-25')
      expect(out.text, q).toContain('压力滴定')
      expect(out.text, q).not.toContain(SLEEP_HYGIENE)
      expect(out.evidenceNote, q).toBeNull()
    }
  })
})

describe('打鼾伴白天犯困：OSA 常见信号，建议睡眠门诊评估', () => {
  it('「晚上打鼾、白天犯困，需要检查吗？」切题', () => {
    const out = ask('晚上打鼾、白天犯困，需要检查吗？')
    expect(out.ruleIds).toContain('AR-26')
    expect(out.text).toContain('打鼾同时白天犯困')
    expect(out.text).toContain('常见信号')
    expect(out.text).toContain('睡眠门诊')
    expect(out.text).toContain('呼吸科')
    expect(out.text).toContain('睡眠监测')
    expect(out.text).toContain('及时就医')
    // 不做判断、不给治疗建议
    expect(out.text).toContain('不做判断')
    expect(out.text).not.toContain(SLEEP_HYGIENE)
    expect(out.evidenceNote).toBeNull()
    expect((out.kb ?? []).map((k) => k.kbId)).toContain('KB-0404')
  })

  it('同类变体同样切题：「打呼噜很响还老犯困」「嗜睡要不要做睡眠监测」', () => {
    for (const q of ['打呼噜很响，白天老犯困', '晚上打鼾还白天嗜睡，要去检查吗', '打鼾需不需要做睡眠监测']) {
      const out = ask(q)
      expect(out.ruleIds, q).toContain('AR-26')
      expect(out.text, q).toContain('睡眠门诊')
      expect(out.text, q).not.toContain(SLEEP_HYGIENE)
      expect(out.evidenceNote, q).toBeNull()
    }
  })
})

describe('匹配层：意图与话术候选都能命中', () => {
  it('意图归到知识科普（INT-07），不是低置信兜底', () => {
    for (const q of ['最近睡觉质量不好，需要带家用呼吸机吗', '晚上打鼾、白天犯困，需要检查吗？']) {
      const c = classify(q)
      expect(c.intent, q).toBe('INT-07')
      expect(c.confidence, q).toBeGreaterThanOrEqual(0.7)
    }
  })

  it('LB-1 话术选择命中 AR-25 / AR-26，而不是默认 AR-03', () => {
    expect(judgeTier({ text: '需要带家用呼吸机吗' }).ruleIds).toContain('AR-25')
    expect(judgeTier({ text: '晚上打鼾白天犯困需要检查吗' }).ruleIds).toContain('AR-26')
  })

  it('不误伤睡眠卫生问法：AR-03 仍接「睡前喝酒 / 侧卧」', () => {
    const out = ask('睡前喝酒有影响吗')
    expect(out.ruleIds).toContain('AR-03')
    expect(out.text).toContain(SLEEP_HYGIENE)
  })
})

describe('知识层：整句提问也能召回条目', () => {
  it('长句里带关键词即可命中新条目', () => {
    const cases: Array<[string, string]> = [
      ['最近睡觉质量不好，需要带家用呼吸机吗', 'KB-0403'],
      ['睡觉质量差，想买台呼吸机', 'KB-0403'],
      ['晚上打鼾、白天犯困，需要检查吗？', 'KB-0404'],
      ['打呼噜很响，白天老犯困', 'KB-0404'],
    ]
    for (const [q, id] of cases) {
      const r = retrieve(SEED_ENTRIES, {
        query: q,
        levels: ['SRC-1', 'SRC-2', 'SRC-4'],
        minScore: DEFAULT_MIN_SCORE,
        now: DAY,
      })
      expect(r.kbIds, q).toContain(id)
    }
  })
})
