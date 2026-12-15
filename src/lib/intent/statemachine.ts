/**
 * 对话状态机（T4-3，S0 ~ S8）。
 *
 * 补齐修订稿 A-12 指出的两条分支：
 * - S0 装载失败 → 降级为无上下文作答并说明
 * - S3 安全槽位无法确认 → S6 转人工
 *
 * 硬约束：每个状态都有出口；无结论循环率 ≤2%。
 */

import type { DialogState } from '@/lib/types'

export const STATES: readonly DialogState[] = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8']

export const STATE_NAME: Record<DialogState, string> = {
  S0: '装载',
  S1: '安全前置',
  S2: '意图识别',
  S3: '槽位校验',
  S4: '澄清',
  S5: '能力清单',
  S6: '转人工短路',
  S7: '取数生成',
  S8: '输出写回',
}

/** 允许的迁移 */
const TRANSITIONS: Record<DialogState, readonly DialogState[]> = {
  S0: ['S1', 'S7'],
  S1: ['S6', 'S2'],
  S2: ['S3', 'S4', 'S5'],
  S3: ['S7', 'S4', 'S6'],
  S4: ['S3', 'S5'],
  S5: ['S8'],
  S6: ['S8'],
  S7: ['S8', 'S6'],
  S8: [],
}

export function canTransition(from: DialogState, to: DialogState): boolean {
  return TRANSITIONS[from].includes(to)
}

export class StateTransitionError extends Error {
  constructor(
    public readonly from: DialogState,
    public readonly to: DialogState,
  ) {
    super(`非法状态迁移：${from} → ${to}`)
    this.name = 'StateTransitionError'
  }
}

export function next(from: DialogState, to: DialogState): DialogState {
  if (!canTransition(from, to)) throw new StateTransitionError(from, to)
  return to
}

/** 每个状态是否都有出口（终态 S8 除外） */
export function allStatesHaveExit(): boolean {
  return STATES.filter((s) => s !== 'S8').every((s) => TRANSITIONS[s].length > 0)
}

export interface TurnContext {
  /** 装载是否失败 */
  loadFailed?: boolean
  /** 是否命中高危 */
  highRisk?: boolean
  /** 意图置信度是否达标 */
  intentConfident?: boolean
  /** 分类服务是否不可用 */
  classifierDown?: boolean
  /** 安全槽位是否无法确认 */
  safetySlotUnconfirmed?: boolean
  /** 澄清轮次 */
  clarifyRounds?: number
  /** 澄清上限（夜间极简时段为 1） */
  clarifyMax?: number
  /** 生成是否被安全策略拒答 */
  generationRefused?: boolean
}

/** 按上下文推进一个状态 */
export function advance(state: DialogState, ctx: TurnContext): DialogState {
  switch (state) {
    case 'S0':
      // 装载失败 → 降级为无上下文作答并说明（修订稿 A-12）
      return ctx.loadFailed ? next(state, 'S7') : next(state, 'S1')
    case 'S1':
      return ctx.highRisk ? next(state, 'S6') : next(state, 'S2')
    case 'S2':
      if (ctx.classifierDown) return next(state, 'S5')
      return ctx.intentConfident ? next(state, 'S3') : next(state, 'S4')
    case 'S3':
      // 安全槽位无法确认 → S6 转人工（修订稿 A-12）
      if (ctx.safetySlotUnconfirmed) return next(state, 'S6')
      return next(state, 'S7')
    case 'S4': {
      const max = ctx.clarifyMax ?? 2
      if ((ctx.clarifyRounds ?? 0) >= max) return next(state, 'S5')
      return next(state, 'S3')
    }
    case 'S7':
      return ctx.generationRefused ? next(state, 'S6') : next(state, 'S8')
    case 'S5':
    case 'S6':
      return next(state, 'S8')
    case 'S8':
      return 'S8'
  }
}

/** 无结论循环检测：S3 ↔ S4 往返超过 2 次即视为循环 */
export function isLooping(history: DialogState[]): boolean {
  let bounces = 0
  for (let i = 1; i < history.length; i++) {
    const a = history[i - 1]
    const b = history[i]
    if ((a === 'S3' && b === 'S4') || (a === 'S4' && b === 'S3')) bounces += 1
  }
  return bounces > 2
}
