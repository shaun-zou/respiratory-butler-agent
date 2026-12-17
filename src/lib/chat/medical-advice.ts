/**
 * 「就医」出口的语义动作（medical_advice）。
 *
 * 之前「就医 / 就医指引 / 就医路径」被当成普通聊天文本重发，落进通用澄清；
 * 现在服务端直接返回固定的 SA-6 就医提示 + 两个出口（拨打 120 / 转人工），
 * 不进入澄清、不新增医学结论，复用既有 SA-6 与急救文案。
 */

export const MEDICAL_CALL_EXIT = '拨打 120'
export const MEDICAL_HANDOFF_EXIT = '转人工'

const MEDICAL_EXIT = /就医|就医指引|就医路径|看医生|去急诊/

/** 是否是「就医」类出口 */
export function isMedicalExit(text: string): boolean {
  return MEDICAL_EXIT.test(text)
}
