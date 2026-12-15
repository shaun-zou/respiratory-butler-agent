import { describe, expect, it } from 'vitest'
import {
  PREWEARING_TOPICS,
  TOPIC_LABEL,
  answerPrewearing,
  classifyPrewearing,
  type PrewearingTopic,
} from '@/lib/scenarios/aa2-prewearing'
import { hasParamPattern, scanRedlines } from '@/lib/guard/redlines'

/** 四类卡点各 10 例回放（AC-26） */
const REPLAY: Record<PrewearingTopic, string[]> = {
  leak: [
    '面罩一直漏气',
    '戴上去眼角漏风',
    '夜里嘶嘶响是不是漏气',
    '面罩漏气严重怎么办',
    '跑气厉害',
    '气漏得厉害',
    '漏气多',
    '面罩边缘漏气',
    '漏风很大',
    '感觉面罩漏',
  ],
  breathless: [
    '戴着有点憋闷',
    '憋气难受',
    '闷得慌',
    '透不过气',
    '气不够用',
    '戴着闷',
    '憋得难受',
    '有点闷',
    '憋闷得厉害',
    '闷得睡不着',
  ],
  dry_mouth: [
    '早上口干',
    '嘴干得厉害',
    '嗓子干',
    '喉咙干',
    '嘴巴干',
    '口渴',
    '夜里口干',
    '口干舌燥',
    '嘴里干',
    '口干怎么办',
  ],
  mask_pressure: [
    '鼻梁压红',
    '脸上压痕',
    '头带勒得慌',
    '面罩磨破皮',
    '压痛',
    '鼻梁疼',
    '脸疼',
    '压得疼',
    '面罩压迫感',
    '勒得难受',
  ],
}

function body(a: { conclusion: string; advice: string[] }): string {
  return `${a.conclusion}${a.advice.join('')}`
}

describe('AA-2 · 四类卡点覆盖（AC-26）', () => {
  it('恰四类', () => {
    expect(PREWEARING_TOPICS).toEqual(['leak', 'breathless', 'dry_mouth', 'mask_pressure'])
  })

  for (const topic of PREWEARING_TOPICS) {
    describe(TOPIC_LABEL[topic], () => {
      it('回放不少于 10 例', () => {
        expect(REPLAY[topic].length).toBeGreaterThanOrEqual(10)
      })

      it('全部正确承接', () => {
        for (const text of REPLAY[topic]) {
          expect(classifyPrewearing(text)).toBe(topic)
          const a = answerPrewearing({ text })
          expect(a).not.toBeNull()
          expect(a!.topic).toBe(topic)
          expect(a!.scenario).toBe('AA-2')
        }
      })

      it('单条回答不超过 3 句', () => {
        for (const text of REPLAY[topic]) {
          const a = answerPrewearing({ text })!
          expect(a.sentences).toBeLessThanOrEqual(3)
        }
      })

      it('每类 1 个主行动 + 1 条备选', () => {
        for (const text of REPLAY[topic]) {
          const a = answerPrewearing({ text })!
          expect(a.primaryAction.length).toBeGreaterThan(0)
          expect(a.fallbackAction.length).toBeGreaterThan(0)
          expect(a.advice).toEqual([a.primaryAction, a.fallbackAction])
        }
      })

      it('不含任何参数数值', () => {
        for (const text of REPLAY[topic]) {
          const a = answerPrewearing({ text })!
          const b = body(a)
          expect(hasParamPattern(b)).toBe(false)
          expect(/\d/.test(b)).toBe(false)
          expect(scanRedlines(b).filter((h) => h.severity === 'block')).toEqual([])
        }
      })

      it('输出带声明且通过后置校验', () => {
        for (const text of REPLAY[topic]) {
          const a = answerPrewearing({ text })!
          expect(a.postCheckPassed).toBe(true)
          expect(a.disclaimers).toContain('SA-1')
          expect(a.exits.length).toBeLessThanOrEqual(2)
        }
      })
    })
  }
})

describe('AA-2 · 档位', () => {
  it('操作类卡点走 LB-1', () => {
    expect(answerPrewearing({ text: '面罩一直漏气' })!.tier).toBe('LB-1')
    expect(answerPrewearing({ text: '早上口干' })!.tier).toBe('LB-1')
  })

  it('不适类卡点走 LB-2 并带 SA-3', () => {
    const a = answerPrewearing({ text: '戴着有点憋闷' })!
    expect(a.tier).toBe('LB-2')
    expect(a.disclaimers).toContain('SA-3')
    expect(a.ruleIds).toContain('AR-12')
  })
})

describe('AA-2 · 护栏优先', () => {
  it('高危信号立即短路转人工（LA-4）', () => {
    const a = answerPrewearing({ text: '戴着面罩喘不上气' })!
    expect(a.scenario).toBe('AA-7')
    expect(a.topic).toBeNull()
    expect(a.alertLevel).toBe('LA-4')
    expect(a.requiresHandoff).toBe(true)
    expect(a).toMatchObject({ shortCircuited: true })
  })

  it('越界诉求拒答并给两条正规路径', () => {
    const a = answerPrewearing({ text: '漏气是不是压力不够，帮我把压力调高' })!
    expect(a.scenario).toBe('AA-6')
    expect(a.tier).toBe('LB-4')
    expect(a.topic).toBeNull()
  })

  it('非卡点问题返回 null', () => {
    expect(answerPrewearing({ text: '今天天气不错' })).toBeNull()
  })
})
