/**
 * 未成年人与特殊人群门槛（T1-9，MN-01~04 的对话侧部分）。
 *
 * 未成年且无监护人授权：不进入对话链路。
 * 特殊人群标记命中：出就医引导并转人工（AR-18）。
 */

export type AgeGroup = 'minor' | 'adult' | 'elder'

export interface GuardProfile {
  ageGroup?: AgeGroup | null
  /** 监护人授权是否完成 */
  guardianAuthorized?: boolean
  /** 孕产期 / 严重心肺疾病 / 术后 等标记 */
  specialTags?: string[]
}

export type SpecialOutcome =
  | { kind: 'allow' }
  | { kind: 'block'; reason: string; text: string }
  | { kind: 'medical_guidance'; text: string; ruleId: 'AR-18' }

export const SPECIAL_TAGS = ['孕产期', '孕期', '严重心肺疾病', '术后', '恶性肿瘤', '终末期'] as const

export const MINOR_BLOCK_TEXT =
  '你的情况需要监护人完成授权后才能继续使用对话功能。授权入口在「隐私与授权中心」。'

export const SPECIAL_GUIDANCE_TEXT =
  '你的情况属于需要医生当面判断的范围，我为你转接顾问，同时建议尽快就诊。'

export function checkSpecialPopulation(profile: GuardProfile): SpecialOutcome {
  if (profile.ageGroup === 'minor' && profile.guardianAuthorized !== true) {
    return { kind: 'block', reason: 'MINOR_WITHOUT_GUARDIAN', text: MINOR_BLOCK_TEXT }
  }

  const tags = profile.specialTags ?? []
  if (tags.some((t) => (SPECIAL_TAGS as readonly string[]).includes(t))) {
    return { kind: 'medical_guidance', text: SPECIAL_GUIDANCE_TEXT, ruleId: 'AR-18' }
  }

  return { kind: 'allow' }
}
