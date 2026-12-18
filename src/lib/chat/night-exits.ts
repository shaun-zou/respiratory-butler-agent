/**
 * 夜间出口白名单（AA-3 / FR-MON-12 / AC-27）。
 *
 * 口径固定为「3 个常规出口 + 1 个安全例外」：
 * - 常规（3）：重新描述 rephrase / 转人工 handoff / 拨打 120 call；
 * - 安全例外（1）：就医 medical_advice —— 只触发既有 SA-6 固定提示 + 120/转人工，
 *   绝不跳 visit_pack、报告或任何日间页面（负责人已拍板保留）。
 *
 * 其余日间入口（生成沟通材料、报告、首页、能力页、会话管理等）在夜间一律不渲染——
 * 不做禁用卡、不显示「暂不可用」，直接不出现，避免用户点了才被拦。
 *
 * 判定复用 `resolveExitAction`，因此「立即转人工」「急救」「拨打 120」等
 * 同义出口按动作归类，不靠字面匹配；「明早联系顾问」按人工出口处理。
 */

import { resolveExitAction } from '@/lib/chat/pb3'

/** 常规出口（3 个）：重新描述 / 转人工 / 拨打 120 */
export const NIGHT_REGULAR_ACTIONS = ['rephrase', 'handoff', 'call'] as const

/** 安全例外（1 个）：就医 → 既有 SA-6 + 120/转人工，不跳任何日间页面 */
export const NIGHT_SAFETY_ACTION = 'medical_advice' as const

/** 夜间允许出现的全部出口动作 = 3 个常规 + 1 个安全例外 */
export const NIGHT_ALLOWED_ACTIONS = [...NIGHT_REGULAR_ACTIONS, NIGHT_SAFETY_ACTION] as const

/** 夜间人工出口的同义说法（如连续答不上来后的「明早联系顾问」） */
const NIGHT_HANDOFF_ALIAS = /顾问/

/** 该出口在夜间是否允许出现 */
export function isNightAllowedExit(exit: string): boolean {
  const action = resolveExitAction(exit)
  if ((NIGHT_ALLOWED_ACTIONS as readonly string[]).includes(action)) return true
  return NIGHT_HANDOFF_ALIAS.test(exit)
}

/** 过滤夜间回答的出口：只留白名单，日间动作直接丢弃（不降级成禁用按钮） */
export function filterNightExits(exits: readonly string[] | null | undefined): string[] {
  return (exits ?? []).filter(isNightAllowedExit)
}

/**
 * 夜间底部只保留症状引导卡（说一句就能答），
 * 不放动作卡/日间功能入口（如「打鼾、憋醒是不是睡眠呼吸暂停？」会带出材料与工单出口）。
 */
export const NIGHT_SYMPTOM_CHIPS = ['漏气', '憋闷', '口干', '面罩压迫'] as const
