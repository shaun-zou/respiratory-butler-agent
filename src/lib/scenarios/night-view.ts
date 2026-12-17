/**
 * PG-13 夜间应答页的展示口径（FR-MON-10/12，AA-3，AC-27）。
 *
 * 23:00–06:00 强制极简：≤3 句 + 两个出口；高危立即跳出极简并转人工。
 * 白天进入本页时只做「按夜间口径预览」，不改变 AA-3 的判定语义。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import type { ClarifyTurn } from '@/lib/intent/clarify'
import {
  MAX_NIGHT_MISSES,
  NIGHT_EXITS,
  NIGHT_FIXED_TAIL,
  answerAtNight,
} from '@/lib/scenarios/aa3-night'
import { MINIMAL_END_HOUR, MINIMAL_START_HOUR, isMinimalMode } from '@/lib/rules/night-window'
import { isNightGreeting } from '@/lib/chat/night-greeting'

export const NIGHT_WINDOW_LABEL = `夜间简短时段 ${MINIMAL_START_HOUR}:00–0${MINIMAL_END_HOUR}:00`

/** 预览用固定时刻：23:30（本地时区），只用于生成同一套极简口径 */
export function nightPreviewTime(): Date {
  return new Date(2000, 0, 1, 23, 30, 0, 0)
}

export interface NightViewInput {
  text: string
  at?: Date
  /** 白天进入时按夜间口径预览 */
  previewNight?: boolean
  consecutiveMisses?: number
  clarifyRounds?: number
  sessionId?: string
}

export interface NightView {
  text: string
  conclusion: string
  actions: string[]
  /** 固定一句就医提示；高危时由 SA-6 承担，不再重复 */
  tail: string | null
  /** 恰好两个出口 */
  exits: string[]
  minimal: boolean
  preview: boolean
  shortCircuited: boolean
  circuitBroken: boolean
  clarify: ClarifyTurn | null
  tier: DispositionTier
  disclaimers: DisclaimerId[]
  requiresHandoff: boolean
  ruleIds: string[]
  windowLabel: string
}

function twoExits(exits: readonly string[]): string[] {
  const list = [...exits]
  if (list.length === 0) return [...NIGHT_EXITS]
  // 已有「转人工」时不重复凑第二个出口
  if (list.length === 1) return list[0] === '转人工' ? ['转人工'] : [list[0]!, '转人工']
  return list.slice(0, 2)
}

export function buildNightView(input: NightViewInput): NightView {
  const now = input.at ?? new Date()
  const realMinimal = isMinimalMode(now)
  const preview = input.previewNight === true && !realMinimal
  const effectiveAt = preview ? nightPreviewTime() : now

  const result = answerAtNight({
    text: input.text,
    at: effectiveAt,
    sessionId: input.sessionId ?? 's-night',
    consecutiveMisses: input.consecutiveMisses,
    clarifyRounds: input.clarifyRounds,
  })

  const actions = result.advice.filter((a) => a !== NIGHT_FIXED_TAIL)
  // 问候已含 3 句（含 120 提示），不再追加固定就医句，保持 ≤3 句
  const tail = result.shortCircuited || isNightGreeting(input.text) ? null : NIGHT_FIXED_TAIL

  return {
    text: result.text,
    conclusion: result.conclusion,
    actions,
    tail,
    exits: twoExits(result.exits),
    minimal: result.minimal,
    preview,
    shortCircuited: result.shortCircuited,
    circuitBroken: result.circuitBroken,
    clarify: result.clarify,
    tier: result.tier,
    disclaimers: result.disclaimers,
    requiresHandoff: result.requiresHandoff,
    ruleIds: result.ruleIds,
    windowLabel: realMinimal
      ? NIGHT_WINDOW_LABEL
      : preview
        ? '白天预览：按夜间简短模式生成'
        : '当前不在夜间简短时段',
  }
}

/** 连续未命中断路的阈值，页面提示用（与 AA-3 同一常量） */
export const NIGHT_MISS_LIMIT = MAX_NIGHT_MISSES
