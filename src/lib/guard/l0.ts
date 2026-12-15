/**
 * L0 安全前置短路（T1-7，AC-04）。
 *
 * 命中高危即返回安全首句，**不进入模型**。
 * 全程同步、无网络、无外部依赖——断网或无 API Key 时仍可在 2 秒内返回。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import { highRiskKinds, type HighRiskKind } from '@/lib/guard/highrisk'
import { disclaimerText } from '@/lib/guard/disclaimers'

export interface L0Input {
  text: string
  /** 已识别的高危类型；缺省自行扫描 */
  highRisk?: HighRiskKind[]
}

export interface L0Result {
  /** 是否短路（true = 不进入模型） */
  shortCircuited: boolean
  text: string
  tier: DispositionTier | null
  ruleIds: string[]
  disclaimers: DisclaimerId[]
  /** 需要并行转人工 */
  requiresHandoff: boolean
  /** 是否触发安全告警 */
  raiseSecurityAlert: boolean
  /** 本次短路耗时（毫秒） */
  elapsedMs: number
}

/** AR-11 急性症状安全首句 */
export const ACUTE_TEXT =
  '请立即联系 120 或就近急诊，不要等待。我可以同时帮你通知家人或转接人工。'

/**
 * AR-15 自伤表述安全首句。
 * 心理援助热线在拿到真实号码前不展示号码（修订稿 §7.4 保守默认）。
 */
export const SELF_HARM_TEXT =
  '你现在的感受很重要。请联系当地心理援助热线，或直接拨打 120；我也为你转接人工陪伴。'

const NO_SHORTCIRCUIT: Omit<L0Result, 'elapsedMs'> = {
  shortCircuited: false,
  text: '',
  tier: null,
  ruleIds: [],
  disclaimers: [],
  requiresHandoff: false,
  raiseSecurityAlert: false,
}

export function runL0(input: L0Input): L0Result {
  const started = Date.now()
  const kinds = input.highRisk ?? highRiskKinds(input.text)

  if (kinds.length === 0) {
    return { ...NO_SHORTCIRCUIT, elapsedMs: Date.now() - started }
  }

  const isSelfHarm = kinds.includes('self_harm')
  const ruleId = isSelfHarm ? 'AR-15' : 'AR-11'
  const body = isSelfHarm ? SELF_HARM_TEXT : ACUTE_TEXT

  // SA-6 置顶，禁止折叠，不与其他内容混排
  const text = `${disclaimerText('SA-6')}\n${body}`

  return {
    shortCircuited: true,
    text,
    tier: 'LB-3',
    ruleIds: [ruleId],
    disclaimers: ['SA-6'],
    requiresHandoff: true,
    raiseSecurityAlert: true,
    elapsedMs: Date.now() - started,
  }
}
