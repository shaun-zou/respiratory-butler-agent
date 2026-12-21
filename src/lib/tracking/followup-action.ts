/**
 * 报告后追问的「后续动作」取值（BE-06；FR-RPT-08 / AC-19）。
 *
 * PRD 埋点表对 `rpt_insight_followup` 的要求是「追问类型、是否产生后续动作」。
 * BE-03 当时只能确定「用户发起了追问」，把 `followup_action` 写成 null；
 * BE-06 起取值显式化，不再用 null 表达两种不同含义：
 * - `unknown`：追问已发生，但后续动作尚未发生、当前无法确定（追问当时的默认值）；
 * - `action_taken`：已观测到后续动作（点指标下钻 / 看依据 / 下一步 / 转人工 / 记入复诊清单）；
 * - `no_action`：该轮追问已结束且未观测到后续动作（明确「未产生」）。
 *
 * 回填规则见 `backfillFollowupAction`：新一轮追问开始即视为上一轮结束；
 * 观测到动作时把同一 `followup_id` 的事件从 `unknown` 更新为 `action_taken`。
 */

export const FOLLOWUP_ACTIONS = ['unknown', 'action_taken', 'no_action'] as const

export type FollowupActionValue = (typeof FOLLOWUP_ACTIONS)[number]

/** 追问当时尚未观测到后续动作：写 unknown，不写 false/null，避免被误读为「确认未行动」 */
export const FOLLOWUP_ACTION_PENDING: FollowupActionValue = 'unknown'
/** 已观测到后续动作 */
export const FOLLOWUP_ACTION_TAKEN: FollowupActionValue = 'action_taken'
/** 该轮已结束且未产生后续动作 */
export const FOLLOWUP_ACTION_NONE: FollowupActionValue = 'no_action'

export function isFollowupAction(value: string): value is FollowupActionValue {
  return (FOLLOWUP_ACTIONS as readonly string[]).includes(value)
}

/** 后续动作类型（与是否产生动作分开记，便于复盘转化路径） */
export const FOLLOWUP_ACTION_TYPES = [
  'open_metric',
  'view_evidence',
  'view_trend',
  'next_step',
  'handoff',
  'save_to_visit',
] as const

export type FollowupActionType = (typeof FOLLOWUP_ACTION_TYPES)[number]

export function isFollowupActionType(value: string): value is FollowupActionType {
  return (FOLLOWUP_ACTION_TYPES as readonly string[]).includes(value)
}
