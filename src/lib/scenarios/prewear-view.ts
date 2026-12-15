/**
 * PG-08 佩戴前卡点的页面口径（FR-PREP-03/04/10/11，AA-2，AC-26）。
 *
 * 四类卡点各 1 主行动 + 1 备选；单条 ≤3 句且不含参数数值。
 * 文案与档位全部来自 AA-2 的既有实现，本模块只负责组织页面数据结构与自检标记。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import {
  PREWEARING_TOPICS,
  TOPIC_LABEL,
  answerForTopic,
  answerPrewearing,
  type PrewearingAnswer,
  type PrewearingTopic,
  type TopicAnswer,
} from '@/lib/scenarios/aa2-prewearing'
import { sentenceCount } from '@/lib/scenarios/shared'

export interface PrewearCard {
  topic: PrewearingTopic
  label: string
  conclusion: string
  primary: string
  fallback: string
  sentences: number
}

/** 卡点页的固定问句：走真实分类器，不直接把 topic 传给场景 */
const CANONICAL_TEXT: Record<PrewearingTopic, string> = {
  leak: '漏气',
  breathless: '憋闷',
  dry_mouth: '口干',
  mask_pressure: '面罩压迫',
}

function cardOf(topic: PrewearingTopic, answer: TopicAnswer): PrewearCard {
  return {
    topic,
    label: TOPIC_LABEL[topic],
    conclusion: answer.conclusion,
    primary: answer.primary,
    fallback: answer.fallback,
    sentences: sentenceCount(`${answer.conclusion}${answer.primary}${answer.fallback}`),
  }
}

/** 四类卡点的默认展示（未作答时也能看到今晚可以自查什么） */
export function prewearCatalog(): PrewearCard[] {
  return PREWEARING_TOPICS.map((topic) => cardOf(topic, answerForTopic(topic)))
}

export interface PrewearAnswerView {
  topic: PrewearingTopic
  label: string
  conclusion: string
  primary: string
  fallback: string
  sentences: number
  /** 单条 ≤3 句（AC-26） */
  sentencesOk: boolean
  /** 是否含参数数值（应恒为 false） */
  hasParameterValue: boolean
  text: string
  exits: string[]
  tier: DispositionTier
  disclaimers: DisclaimerId[]
  requiresHandoff: boolean
}

export const PARAM_VALUE = /\d+\s*(?:cmH2O|hPa|L\/min|毫升|ml|度)/i

function fromScenario(topic: PrewearingTopic, answer: PrewearingAnswer): PrewearAnswerView {
  const primary = answer.primaryAction
  const fallback = answer.fallbackAction
  const body = `${answer.conclusion}${primary}${fallback}`
  const sentences = sentenceCount(body)
  return {
    topic,
    label: TOPIC_LABEL[topic],
    conclusion: answer.conclusion,
    primary,
    fallback,
    sentences,
    sentencesOk: sentences <= 3,
    hasParameterValue: PARAM_VALUE.test(body),
    text: answer.text,
    exits: answer.exits,
    tier: answer.tier,
    disclaimers: answer.disclaimers,
    requiresHandoff: answer.requiresHandoff,
  }
}

/**
 * 按 topic 走一遍真实场景（含 L0 高危与越界前置）。
 *
 * 分类器对固定问句必然命中；万一未命中，退回该类的标准答案，不改变任何话术。
 */
export function buildPrewearAnswer(
  topic: PrewearingTopic,
  ctx: { sessionId?: string; ruleVersion?: string } = {},
): PrewearAnswerView {
  const matched = answerPrewearing({
    text: CANONICAL_TEXT[topic],
    sessionId: ctx.sessionId ?? 's-prewear',
    ruleVersion: ctx.ruleVersion ?? 'v1',
  })
  if (matched !== null) return fromScenario(topic, matched)

  const answer = answerForTopic(topic)
  const sentences = sentenceCount(`${answer.conclusion}${answer.primary}${answer.fallback}`)
  return {
    topic,
    label: TOPIC_LABEL[topic],
    conclusion: answer.conclusion,
    primary: answer.primary,
    fallback: answer.fallback,
    sentences,
    sentencesOk: sentences <= 3,
    hasParameterValue: PARAM_VALUE.test(`${answer.conclusion}${answer.primary}${answer.fallback}`),
    text: `${answer.conclusion}${answer.primary}${answer.fallback}`,
    exits: ['转人工'],
    tier: 'LB-1',
    disclaimers: [],
    requiresHandoff: false,
  }
}

export function isPrewearingTopic(value: string): value is PrewearingTopic {
  return (PREWEARING_TOPICS as readonly string[]).includes(value)
}
