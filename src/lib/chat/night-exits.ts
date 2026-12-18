/**
 * 夜间出口白名单（AA-3 / FR-MON-12 / AC-27）。
 *
 * 夜间只允许「重新描述 / 转人工 / 拨打 120」这三类动作，外加医疗安全出口「就医」
 * （SA-6 → 120/转人工，属安全路径，不是日间功能入口）。
 * 日间入口（生成沟通材料、报告、首页、能力页、会话管理等）在夜间一律不渲染——
 * 不做禁用卡、不显示「暂不可用」，直接不出现，避免用户点了才被拦。
 *
 * 判定复用 `resolveExitAction`，因此「立即转人工」「急救」「拨打 120」等
 * 同义出口按动作归类，不靠字面匹配；「明早联系顾问」按人工出口处理。
 */

import { resolveExitAction } from '@/lib/chat/pb3'

/** call 对应「拨打 120 / 急救 / 急诊」；medical_advice 对应「就医」（SA-6 安全路径） */
export const NIGHT_ALLOWED_ACTIONS = ['rephrase', 'handoff', 'call', 'medical_advice'] as const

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
