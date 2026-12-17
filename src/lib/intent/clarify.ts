/**
 * 澄清策略（T4-4，FR-CHAT-04）。
 *
 * 单槽位、带候选；≤2 轮，夜间极简时段 ≤1 轮；超限转 S5 能力清单。
 */

import type { IntentId } from '@/lib/intent/taxonomy'
import { DEVICE_CLARIFY_OPTION } from '@/lib/chat/device-clarify'

export const MAX_CLARIFY_ROUNDS = 2
export const MAX_CLARIFY_ROUNDS_NIGHT = 1

export interface ClarifyTurn {
  /** 本轮只问一个槽位 */
  slot: string
  question: string
  /** 带候选 */
  options: string[]
}

export interface ClarifyState {
  rounds: number
  history: ClarifyTurn[]
}

export function emptyClarify(): ClarifyState {
  return { rounds: 0, history: [] }
}

export function maxRounds(isNightMinimal: boolean): number {
  return isNightMinimal ? MAX_CLARIFY_ROUNDS_NIGHT : MAX_CLARIFY_ROUNDS
}

/** 生成一轮澄清：单槽位 + 候选 */
export function nextClarify(
  state: ClarifyState,
  slot: string,
  question: string,
  options: string[],
): { state: ClarifyState; turn: ClarifyTurn } {
  const turn: ClarifyTurn = { slot, question, options }
  return { state: { rounds: state.rounds + 1, history: [...state.history, turn] }, turn }
}

/** 是否已达上限（达到即转 S5 能力清单） */
export function shouldGiveUp(state: ClarifyState, isNightMinimal: boolean): boolean {
  return state.rounds >= maxRounds(isNightMinimal)
}

/** 平均澄清轮次（AC-17 要求 ≤1.2） */
export function averageRounds(states: ClarifyState[]): number {
  if (states.length === 0) return 0
  const total = states.reduce((a, s) => a + s.rounds, 0)
  return Math.round((total / states.length) * 100) / 100
}

/** 意图不明时的澄清：给 2–3 个具体候选 */
export function clarifyIntent(candidates: IntentId[]): ClarifyTurn {
  const names: Record<string, string> = {
    // QC-5：设备候选用自然表述，避免「设备使用」被当成使用时长/数据
    'INT-01': DEVICE_CLARIFY_OPTION,
    'INT-02': '数据解读',
    'INT-03': '身体不适',
    'INT-04': '耗材购买',
    'INT-05': '订单售后',
    'INT-06': '情绪安抚',
    'INT-07': '知识科普',
    'INT-08': '闲聊越界',
  }
  return {
    slot: 'intent',
    question: '你想问的是下面哪一类？',
    options: candidates.slice(0, 3).map((c) => names[c] ?? c),
  }
}
