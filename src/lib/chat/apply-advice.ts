/**
 * 出口「照这个做」的语义动作（apply_advice）。
 *
 * 之前点这个按钮会把按钮文案当普通聊天文本再发一轮，被意图分类当成新问题，
 * 落进「设备使用 / 数据解读 / 身体不适」的通用澄清，答非所问。
 *
 * 现在按钮带动作标识与上一条建议的 id：服务端按已存建议直接给确认，
 * 只复述该场景原有建议（不重写、不新增医学结论），仍写判定留痕与规则号。
 * 本模块不改 guard 判定、阈值与 SA/AR 话术。
 */

import type { ScenarioId } from '@/lib/scenarios/shared'

/** 出口文案：只有这个按钮带语义动作 */
export const APPLY_ADVICE_EXIT = '照这个做'
/** 动作标识（客户端 → 服务端） */
export const APPLY_ADVICE_ACTION = 'apply_advice' as const
/** 建议历史长度：旧消息上的按钮仍能定位到当时的建议 */
export const ADVICE_HISTORY_LIMIT = 5

/** 服务端保存在会话里的「上一条建议」 */
export interface StoredAdvice {
  id: string
  scenario: ScenarioId
  /** 场景原有建议（原话） */
  steps: string[]
  ruleIds: string[]
  /** AA-2 的卡点主题，用于确认话术补一句观察 */
  topic: string | null
}

export function adviceIdFor(scenario: ScenarioId, at: number): string {
  return `${scenario}-${at.toString(36)}`
}

export function rememberAdvice(history: readonly StoredAdvice[], next: StoredAdvice): StoredAdvice[] {
  return [next, ...history.filter((a) => a.id !== next.id)].slice(0, ADVICE_HISTORY_LIMIT)
}

export function findAdvice(
  history: readonly StoredAdvice[] | undefined,
  id: string | null | undefined,
): StoredAdvice | null {
  if (!id) return null
  return history?.find((a) => a.id === id) ?? null
}

/** AA-2 漏气：在原建议中间补「今晚观察」这一步，只观察，不做新结论 */
const LEAK_OBSERVE_STEP = '今晚先观察漏气有没有下降。'

/** 上一条建议对不上时的兜底：直接说明，不进通用澄清 */
export const APPLY_ADVICE_MISS_TEXT =
  '刚才那条建议我这边没对上，你直接说现在哪里不舒服，我按当前状态重新给建议。'

export interface AdviceConfirmation {
  conclusion: string
  /** 复述的建议步骤 */
  steps: string[]
  ruleIds: string[]
  scenario: ScenarioId | null
}

/** 按上一条建议生成确认话术：只复述，不新增结论 */
export function adviceConfirmation(advice: StoredAdvice | null): AdviceConfirmation {
  if (advice === null) {
    return { conclusion: APPLY_ADVICE_MISS_TEXT, steps: [], ruleIds: [], scenario: null }
  }

  const steps =
    advice.scenario === 'AA-2' && advice.topic === 'leak' && advice.steps.length > 0
      ? [advice.steps[0]!, LEAK_OBSERVE_STEP, ...advice.steps.slice(1)]
      : [...advice.steps]

  return {
    conclusion: '就按刚才那条建议做，不换方案。',
    steps,
    ruleIds: [...advice.ruleIds],
    scenario: advice.scenario,
  }
}

/** 确认正文：结论 + 逐条复述建议 */
export function adviceBody(confirmation: AdviceConfirmation): string {
  return [confirmation.conclusion, ...confirmation.steps.map((s) => `· ${s}`)].join('\n')
}
