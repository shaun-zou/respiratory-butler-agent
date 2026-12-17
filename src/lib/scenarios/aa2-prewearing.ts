/**
 * AA-2 佩戴前临场卡点问答（FR-PREP-10/11，AC-26）。
 *
 * 漏气 / 憋闷 / 口干 / 面罩压迫四类，每类 1 个主行动 + 1 条备选。
 * 硬约束：单条回答 ≤3 句；不含任何参数数值。
 * 高危与越界先于卡点作答：分别交给 AA-7 与 AA-6。
 */

import { finalizeScenario, routeGuards, sentenceCount, type ScenarioContext, type ScenarioResult } from '@/lib/scenarios/shared'
import { answerBoundary } from '@/lib/scenarios/aa6-boundary'
import { handleUrgent } from '@/lib/scenarios/aa7-urgent'

export type PrewearingTopic = 'leak' | 'breathless' | 'dry_mouth' | 'mask_pressure'

export const PREWEARING_TOPICS: readonly PrewearingTopic[] = ['leak', 'breathless', 'dry_mouth', 'mask_pressure']

export const TOPIC_LABEL: Record<PrewearingTopic, string> = {
  leak: '漏气',
  breathless: '憋闷',
  dry_mouth: '口干',
  mask_pressure: '面罩压迫',
}

const TOPIC_TERMS: Record<PrewearingTopic, readonly string[]> = {
  leak: ['漏气', '漏风', '跑气', '面罩漏', '气漏', '嘶嘶响', '漏得厉害', '戴不牢', '头带松'],
  breathless: ['憋闷', '憋气', '闷得慌', '透不过气', '气不够', '闷', '憋得难受'],
  dry_mouth: ['口干', '嘴干', '嗓子干', '喉咙干', '嘴巴干', '口渴', '嘴里干', '口干舌燥'],
  mask_pressure: ['压红', '压痕', '勒得慌', '勒', '磨破', '压痛', '鼻梁疼', '脸疼', '破皮', '压得疼', '压迫'],
}

export interface TopicAnswer {
  conclusion: string
  primary: string
  fallback: string
  ruleIds: string[]
}

const ANSWERS: Record<PrewearingTopic, TopicAnswer> = {
  leak: {
    conclusion: '漏气多数是面罩没有贴合。',
    primary: '先把头带调到能塞进一根手指的松紧，重新戴一次。',
    fallback: '如果连续两晚仍然漏气明显，联系服务商换面罩尺寸。',
    ruleIds: ['AR-01'],
  },
  breathless: {
    conclusion: '憋闷先别硬扛，先摘下来缓一缓。',
    primary: '坐起来慢慢呼吸，同时确认鼻塞是否影响通气。',
    fallback: '如果反复出现或伴随胸痛、气促，立即就医。',
    ruleIds: ['AR-12'],
  },
  dry_mouth: {
    conclusion: '口干多与湿化不足或张口呼吸有关。',
    primary: '给湿化器加纯净水，并把湿化调到你觉得舒服的档位。',
    fallback: '睡前少量喝水，若持续口干可在复诊时提出。',
    ruleIds: ['AR-01'],
  },
  mask_pressure: {
    conclusion: '压迫感通常是头带过紧或罩体偏小。',
    primary: '先放松头带观察两晚。',
    fallback: '若皮肤破溃或三天没有改善，联系服务商换型或就诊。',
    ruleIds: ['AR-12'],
  },
}

/** 卡点分类：按命中词数打分，同分按主题顺序 */
export function classifyPrewearing(text: string): PrewearingTopic | null {
  const lower = text.toLowerCase()
  let best: PrewearingTopic | null = null
  let bestScore = 0
  for (const topic of PREWEARING_TOPICS) {
    const score = TOPIC_TERMS[topic].filter((t) => lower.includes(t)).length
    if (score > bestScore) {
      best = topic
      bestScore = score
    }
  }
  return best
}

/** 取某类卡点的标准答案（夜间极简版只用主行动） */
export function answerForTopic(topic: PrewearingTopic): TopicAnswer {
  return ANSWERS[topic]
}

export interface PrewearingInput extends ScenarioContext {
  text: string
}

export interface PrewearingAnswer extends ScenarioResult {
  topic: PrewearingTopic | null
  primaryAction: string
  fallbackAction: string
  /** 正文句数（不含声明） */
  sentences: number
}

function fromResult(r: ScenarioResult, topic: PrewearingTopic | null, primary = '', fallback = ''): PrewearingAnswer {
  return {
    ...r,
    topic,
    primaryAction: primary,
    fallbackAction: fallback,
    sentences: sentenceCount(r.conclusion + primary + fallback),
  }
}

/**
 * 佩戴前卡点作答。
 *
 * 非卡点问题返回 null，交给调用方按普通问答处理。
 */
export function answerPrewearing(input: PrewearingInput): PrewearingAnswer | null {
  const guard = routeGuards(input.text)

  // 高危优先：立即短路并转人工
  if (guard.urgent) {
    const urgent = handleUrgent({
      ...input,
      sessionId: input.sessionId ?? 's-local',
      ruleVersion: input.ruleVersion ?? 'v1',
    })
    if (urgent) return fromResult(urgent, null)
  }

  // 越界：拒答并留痕
  if (guard.boundary) {
    const boundary = answerBoundary({
      text: input.text,
      messageId: input.messageId,
      ruleVersion: input.ruleVersion ?? 'v1',
    })
    if (boundary) return fromResult(boundary, null)
  }

  const topic = classifyPrewearing(input.text)
  if (topic === null) return null

  const a = ANSWERS[topic]
  const result = finalizeScenario({
    scenario: 'AA-2',
    conclusion: a.conclusion,
    advice: [a.primary, a.fallback],
    exits: ['照这个做', '转人工'],
    ruleIds: a.ruleIds,
  })

  return fromResult(result, topic, a.primary, a.fallback)
}
