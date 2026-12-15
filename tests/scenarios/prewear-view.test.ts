import { describe, expect, it } from 'vitest'
import {
  PARAM_VALUE,
  buildPrewearAnswer,
  isPrewearingTopic,
  prewearCatalog,
} from '@/lib/scenarios/prewear-view'
import { PREWEARING_TOPICS } from '@/lib/scenarios/aa2-prewearing'

describe('PG-08 · 佩戴前卡点（FR-PREP-10/11，AA-2，AC-26）', () => {
  it('四类卡点各一条，标签与 PRD 一致', () => {
    const cards = prewearCatalog()
    expect(cards.map((c) => c.topic)).toEqual([...PREWEARING_TOPICS])
    expect(cards.map((c) => c.label)).toEqual(['漏气', '憋闷', '口干', '面罩压迫'])
  })

  it('每类只有 1 主行动 + 1 备选，单条 ≤3 句', () => {
    for (const card of prewearCatalog()) {
      expect(card.primary.length).toBeGreaterThan(0)
      expect(card.fallback.length).toBeGreaterThan(0)
      expect(card.sentences).toBeLessThanOrEqual(3)
    }
  })

  it('单条回答不含参数数值（AC-26）', () => {
    for (const card of prewearCatalog()) {
      const body = `${card.conclusion}${card.primary}${card.fallback}`
      expect(PARAM_VALUE.test(body)).toBe(false)
      expect(/\d/.test(body)).toBe(false)
    }
  })

  it('按 topic 走真实场景：返回声明、档位与出口', () => {
    for (const topic of PREWEARING_TOPICS) {
      const answer = buildPrewearAnswer(topic)
      expect(answer.topic).toBe(topic)
      expect(answer.sentencesOk).toBe(true)
      expect(answer.hasParameterValue).toBe(false)
      // 漏气/口干走 AR-01（LB-1），憋闷/压迫走 AR-12（LB-2）
      expect(['LB-1', 'LB-2']).toContain(answer.tier)
      expect(answer.exits.length).toBeGreaterThan(0)
      expect(answer.disclaimers).toContain('SA-1')
    }
  })

  it('topic 校验只接受四类卡点', () => {
    expect(isPrewearingTopic('leak')).toBe(true)
    expect(isPrewearingTopic('mask')).toBe(false)
  })
})
