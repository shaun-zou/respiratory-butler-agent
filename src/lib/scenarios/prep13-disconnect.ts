/**
 * PG-11 摘机与放弃后的次日承接（FR-PREP-13）。
 *
 * 触发：单晚摘机 ≥2 次，或单晚戴机 <1 小时即停止。
 * 输出：原因归类 + 1 条改进 + 不追责表述；连续 3 晚放弃 → 转人工候选。
 * 硬约束：不做依从性说教，不出现「失败 / 不达标 / 必须」等评判词。
 */

import type { NightMetrics } from '@/lib/rules/metrics'
import { formatUsage } from '@/lib/rules/metrics'
import { finalizeScenario, type ScenarioResult } from '@/lib/scenarios/shared'
import { answerForTopic } from '@/lib/scenarios/aa2-prewearing'

export type DisconnectReason =
  | 'breathless'
  | 'dry_mouth'
  | 'leak'
  | 'toilet'
  | 'uncomfortable'
  | 'other'

export const DISCONNECT_REASONS: Record<DisconnectReason, string> = {
  leak: '漏气',
  breathless: '憋闷',
  dry_mouth: '口干',
  toilet: '起夜',
  uncomfortable: '戴着不舒服',
  other: '说不好',
}

/** 连续低使用晚数达到该值即转人工候选（PG-11 状态补充） */
export const DISCONNECT_HANDOFF_NIGHTS = 3

/** 单晚戴机不足该分钟数即视为放弃 */
export const DISCONNECT_MIN_USAGE = 60

/** 单晚摘机次数达到该值即触发承接 */
export const DISCONNECT_MIN_INTERRUPTIONS = 2

/** 不追责表述（固定文案，不随原因变化） */
export const DISCONNECT_TONE = '这次不用勉强，我们只改一件小事。'

const IMPROVEMENT: Record<Exclude<DisconnectReason, 'leak' | 'breathless' | 'dry_mouth'>, string> = {
  toilet: '起夜前先把管路留出余量，回来重新戴好就行。',
  uncomfortable: '今晚先只要求戴十分钟，不舒服就摘，不用硬撑。',
  other: '今晚换一种方式开始：先戴十分钟，觉得可以再继续。',
}

const REASON_RULES: Record<DisconnectReason, string[]> = {
  leak: ['AR-01'],
  breathless: ['AR-12'],
  dry_mouth: ['AR-01'],
  toilet: [],
  uncomfortable: [],
  other: [],
}

export interface DisconnectView {
  triggered: boolean
  /** 昨夜事实（≤2 句） */
  fact: string | null
  tone: string
  reason: DisconnectReason | null
  reasonLabel: string | null
  improvement: string | null
  /** 连续低使用晚数 */
  consecutiveLowNights: number
  /** 是否转人工候选 */
  handoffCandidate: boolean
  exits: string[]
  text: string
  tier: string
  disclaimers: string[]
  ruleIds: string[]
  requiresHandoff: boolean
}

function sortAsc(nights: NightMetrics[]): NightMetrics[] {
  return [...nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
}

export function isDisconnectTriggered(night: NightMetrics | null): boolean {
  if (!night) return false
  if (night.quality !== 'A' && night.quality !== 'B') return false
  return night.interruptions >= DISCONNECT_MIN_INTERRUPTIONS || night.usageMinutes < DISCONNECT_MIN_USAGE
}

export function consecutiveLowNights(nights: NightMetrics[]): number {
  const sorted = sortAsc(nights)
  let count = 0
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const night = sorted[i]!
    if (night.quality !== 'A' && night.quality !== 'B') break
    if (night.usageMinutes >= DISCONNECT_MIN_USAGE) break
    count += 1
  }
  return count
}

/** 昨夜事实：只描述现象，不给评价 */
export function disconnectFact(night: NightMetrics): string {
  if (night.interruptions >= DISCONNECT_MIN_INTERRUPTIONS) {
    return `昨晚戴了 ${formatUsage(night.usageMinutes)}，中途停过 ${night.interruptions} 次。`
  }
  return `昨晚戴了 ${formatUsage(night.usageMinutes)} 就停了。`
}

export function improvementFor(reason: DisconnectReason): string {
  if (reason === 'leak') return answerForTopic('leak').primary
  if (reason === 'breathless') return answerForTopic('breathless').primary
  if (reason === 'dry_mouth') return answerForTopic('dry_mouth').primary
  return IMPROVEMENT[reason]
}

export interface DisconnectInput {
  nights: NightMetrics[]
  reason?: DisconnectReason | null
  ruleVersion?: string
}

export function buildDisconnectView(input: DisconnectInput): DisconnectView {
  const sorted = sortAsc(input.nights)
  const latest = sorted.length > 0 ? sorted[sorted.length - 1]! : null
  const triggered = isDisconnectTriggered(latest)
  const lowNights = consecutiveLowNights(sorted)
  const handoffCandidate = lowNights >= DISCONNECT_HANDOFF_NIGHTS

  if (!latest || !triggered) {
    return {
      triggered: false,
      fact: null,
      tone: DISCONNECT_TONE,
      reason: null,
      reasonLabel: null,
      improvement: null,
      consecutiveLowNights: lowNights,
      handoffCandidate,
      exits: [],
      text: '',
      tier: 'LB-1',
      disclaimers: [],
      ruleIds: [],
      requiresHandoff: false,
    }
  }

  const fact = disconnectFact(latest)
  const reason = input.reason ?? null
  const improvement = reason ? improvementFor(reason) : null
  const ruleIds = reason ? ['AR-06', ...REASON_RULES[reason]] : ['AR-06']
  const exits = handoffCandidate
    ? ['找人工', '今晚换一种方式开始']
    : ['今晚换一种方式开始', '暂不需要']

  const result: ScenarioResult = finalizeScenario({
    scenario: 'PREP-13',
    conclusion: fact,
    advice: improvement ? [improvement] : [],
    exits,
    ruleIds,
    facts: [{ key: 'usage', labels: ['使用时长'], value: formatUsage(latest.usageMinutes) }],
    requiresHandoff: handoffCandidate,
  })

  return {
    triggered: true,
    fact,
    tone: DISCONNECT_TONE,
    reason,
    reasonLabel: reason ? DISCONNECT_REASONS[reason] : null,
    improvement,
    consecutiveLowNights: lowNights,
    handoffCandidate,
    exits: result.exits,
    text: result.text,
    tier: result.tier,
    disclaimers: result.disclaimers,
    ruleIds: result.ruleIds,
    requiresHandoff: result.requiresHandoff,
  }
}

export function isDisconnectReason(value: string): value is DisconnectReason {
  return Object.prototype.hasOwnProperty.call(DISCONNECT_REASONS, value)
}
