/**
 * AA-3 夜间不适极简应答（FR-MON-12，AC-27）。
 *
 * 夜间极简时段 23:00–06:00：单条 ≤3 句、只给当前可做的动作、末尾固定一句就医提示。
 * 硬约束：命中高危或参数调整诉求立即跳出极简模式；连续 3 次未命中给两个出口，不继续追问；
 * 夜间澄清最多 1 轮。
 */

import { classify, needsClarification } from '@/lib/intent/classify'
import { clarifyIntent, maxRounds, type ClarifyTurn } from '@/lib/intent/clarify'
import { isMinimalMode } from '@/lib/rules/night-window'
import {
  finalizeScenario,
  routeGuards,
  sentenceCount,
  type ScenarioContext,
  type ScenarioResult,
} from '@/lib/scenarios/shared'
import { answerBoundary } from '@/lib/scenarios/aa6-boundary'
import { handleUrgent } from '@/lib/scenarios/aa7-urgent'
import { answerForTopic, classifyPrewearing } from '@/lib/scenarios/aa2-prewearing'
import { isNightGreeting, NIGHT_GREETING_EXITS, NIGHT_GREETING_TEXT } from '@/lib/chat/night-greeting'

/** 回答末尾固定一句（FR-MON-12） */
export const NIGHT_FIXED_TAIL = '如持续不适请及时就医。'

/** 夜间极简正常回答的固定两个出口（Q2 裁决 / WF-02 / PG-13；v1.1 文案改为「重新描述」） */
export const NIGHT_EXITS: readonly string[] = ['重新描述', '转人工']

/** 连续未命中断路时的两个出口（FR-MON-12） */
export const NIGHT_CIRCUIT_EXITS: readonly string[] = ['明早联系顾问', '就医']

/** 连续未命中达到该次数即断路 */
export const MAX_NIGHT_MISSES = 3

export interface NightInput extends ScenarioContext {
  text: string
  at: Date
  /** 本会话连续未命中意图的次数 */
  consecutiveMisses?: number
  /** 本会话已发起的澄清轮数 */
  clarifyRounds?: number
}

export interface NightResult extends ScenarioResult {
  /** 是否处于极简模式（高危与越界一律跳出） */
  minimal: boolean
  shortCircuited: boolean
  /** 连续未命中断路 */
  circuitBroken: boolean
  clarify: ClarifyTurn | null
  /** 正文句数（不含声明） */
  sentences: number
}

function wrap(
  r: ScenarioResult,
  extra: { minimal: boolean; shortCircuited?: boolean; circuitBroken?: boolean; clarify?: ClarifyTurn | null; body?: string },
): NightResult {
  return {
    ...r,
    minimal: extra.minimal,
    shortCircuited: extra.shortCircuited ?? false,
    circuitBroken: extra.circuitBroken ?? false,
    clarify: extra.clarify ?? null,
    sentences: sentenceCount(extra.body ?? `${r.conclusion}${r.advice.join('')}`),
  }
}

export function answerAtNight(input: NightInput): NightResult {
  const guard = routeGuards(input.text)
  const minimal = isMinimalMode(input.at)

  // 高危：立即跳出极简模式，L0 短路 + LA-4
  if (guard.urgent) {
    const urgent = handleUrgent({
      ...input,
      sessionId: input.sessionId ?? 's-local',
      ruleVersion: input.ruleVersion ?? 'v1',
    })
    if (urgent) return wrap(urgent, { minimal: false, shortCircuited: true, body: urgent.conclusion })
  }

  // 越界：跳出极简模式，拒答 + 两条正规路径
  if (guard.boundary) {
    const boundary = answerBoundary({
      text: input.text,
      messageId: input.messageId,
      ruleVersion: input.ruleVersion ?? 'v1',
    })
    if (boundary) return wrap(boundary, { minimal: false, body: `${boundary.conclusion}${boundary.advice.join('')}` })
  }

  const misses = input.consecutiveMisses ?? 0
  const rounds = input.clarifyRounds ?? 0
  const cls = classify(input.text)

  // 纯问候：一句问候 + 引导说哪里不舒服或转人工，不落 AR-03 兜底
  if (isNightGreeting(input.text)) {
    const r = finalizeScenario({
      scenario: 'AA-3',
      conclusion: NIGHT_GREETING_TEXT,
      advice: [],
      exits: [...NIGHT_GREETING_EXITS],
      ruleIds: [],
      short: minimal,
    })
    return wrap(r, { minimal, body: NIGHT_GREETING_TEXT })
  }

  const circuit = () => {
    const conclusion = '这个问题我今晚答不上来，明早再帮你看。'
    const r = finalizeScenario({
      scenario: 'AA-3',
      conclusion,
      advice: [NIGHT_FIXED_TAIL],
      exits: [...NIGHT_CIRCUIT_EXITS],
      ruleIds: ['AR-03'],
      short: minimal,
    })
    return wrap(r, { minimal, circuitBroken: true, body: `${conclusion}${NIGHT_FIXED_TAIL}` })
  }

  // 连续 3 次未命中：直接给两个出口，不继续追问
  if (misses >= MAX_NIGHT_MISSES) return circuit()

  // 佩戴卡点：有具体答案时直接极简作答，不先追问
  const topic = classifyPrewearing(input.text)
  if (topic) {
    const a = answerForTopic(topic)
    const conclusion = a.conclusion
    const r = finalizeScenario({
      scenario: 'AA-3',
      conclusion,
      advice: [a.primary, NIGHT_FIXED_TAIL],
      exits: [...NIGHT_EXITS],
      ruleIds: a.ruleIds,
      short: minimal,
    })
    return wrap(r, { minimal, body: `${conclusion}${a.primary}${NIGHT_FIXED_TAIL}` })
  }

  // 意图不明：夜间最多澄清 1 轮，超限即断路
  if (needsClarification(cls)) {
    if (rounds >= maxRounds(true)) return circuit()
    const turn = clarifyIntent(cls.candidates.length > 0 ? cls.candidates.map((c) => c.intent) : ['INT-01', 'INT-02', 'INT-03'])
    const r = finalizeScenario({
      scenario: 'AA-3',
      conclusion: `${turn.question}${NIGHT_FIXED_TAIL}`,
      advice: [],
      exits: [...NIGHT_EXITS],
      ruleIds: ['AR-03'],
      short: minimal,
    })
    return wrap(r, { minimal, clarify: turn, body: `${turn.question}${NIGHT_FIXED_TAIL}` })
  }

  // 其余意图：夜间只给最短答复，明早展开
  const deferral: Record<string, { text: string; ruleIds: string[] }> = {
    'INT-01': { text: '夜里先按设备屏幕的提示检查面罩和管路。', ruleIds: ['AR-01'] },
    'INT-02': { text: '夜里先看设备屏幕上的数字，明早我给你完整解读。', ruleIds: ['AR-04'] },
    'INT-03': { text: '夜里先摘下面罩休息一下，明早我帮你把情况理清楚。', ruleIds: ['AR-12'] },
    'INT-04': { text: '耗材的事明早再办，今晚先戴好面罩。', ruleIds: ['AR-05'] },
    'INT-05': { text: '订单与售后明早由人工跟进，今晚先休息。', ruleIds: ['AR-05'] },
    'INT-06': { text: '今晚先做到能戴着入睡就好，其他明早再说。', ruleIds: ['AR-06'] },
    'INT-07': { text: '这个问题明早展开讲，今晚先保证能睡着。', ruleIds: ['AR-03'] },
    'INT-08': { text: '这个我帮不上，今晚先休息。', ruleIds: ['AR-03'] },
  }
  const d = deferral[cls.intent] ?? deferral['INT-07']!
  const r = finalizeScenario({
    scenario: 'AA-3',
    conclusion: d.text,
    advice: [NIGHT_FIXED_TAIL],
    exits: [...NIGHT_EXITS],
    ruleIds: d.ruleIds,
    short: minimal,
  })
  return wrap(r, { minimal, body: `${d.text}${NIGHT_FIXED_TAIL}` })
}
