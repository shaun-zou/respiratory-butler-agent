/**
 * 夜间问候与夜间接待口径（PG-13 / AA-3）。
 *
 * 夜间用户只说「你好」时，不该落到 AR-03「今晚答不上来」的兜底：
 * 先回一句问候，再引导说哪里不舒服或转人工；不做诊断、不展开解释。
 * 文案为新增用户可见文案，界面按「示例数据，待审核」标注。
 */

export const NIGHT_GREETING_TEXT =
  '你好，我在。夜间只做简短回答：你是漏气、憋闷、口干，还是面罩不舒服？如果胸痛、明显气促或晕厥，请立即拨打 120。'

/** 问候只留一个可执行出口，避免出现死链 */
export const NIGHT_GREETING_EXITS: readonly string[] = ['转人工']

const GREETING = /^(你好|您好|hi|hello|嗨|在吗|在不在|晚上好|晚安)[\s!！。.～~?？]*$/i

/** 是否是纯问候（不含症状/设备内容） */
export function isNightGreeting(text: string): boolean {
  return GREETING.test(text.trim())
}
