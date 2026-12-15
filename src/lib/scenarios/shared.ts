/**
 * 场景处理器公共骨架（STAGE-5）。
 *
 * 统一约定：输入「事实 + 槽位」，输出「结论 + 建议 + LB 档位」。
 * 档位与声明一律由 AR 规则表推出，不在场景里手写档位；
 * 最终文本必须过声明注入与后置校验，与 13 步链路同一套闸门。
 */

import {
  stricterTier,
  type AlertLevel,
  type DisclaimerId,
  type DispositionTier,
} from '@/lib/types'
import { TIER_MIN_DISCLAIMERS, arRule } from '@/lib/guard/tier'
import { injectDisclaimers, type DisclaimerContext } from '@/lib/guard/disclaimers'
import { FALLBACK_TEXT, postCheck, type FactField } from '@/lib/guard/postcheck'
import { highRiskKinds, type HighRiskKind } from '@/lib/guard/highrisk'
import { overreachKinds, type OverreachKind } from '@/lib/guard/overreach'
import type { HandoffMessage, HandoffNightSummary } from '@/lib/handoff/context'

export type ScenarioId =
  | 'AA-1'
  | 'AA-2'
  | 'AA-3'
  | 'AA-4'
  | 'AA-5'
  | 'AA-6'
  | 'AA-7'
  /** BB-5 流失预警与客服工单联动（FR-CHR-08 / AC-30） */
  | 'BB-5'
  /** FR-PREP-12 睡前放松与呼吸练习（M1 文字版） */
  | 'PREP-12'
  /** FR-PREP-13 摘机与放弃后的次日承接 */
  | 'PREP-13'

/** 场景处理器共用的会话上下文（转人工、留痕、穿透判定都要用） */
export interface ScenarioContext {
  sessionId?: string
  messageId?: number
  ruleVersion?: string
  at?: Date
  messages?: HandoffMessage[]
  nights?: HandoffNightSummary[]
  device?: { model: string; firmware: string } | null
  aiActions?: string[]
  alreadyPenetratedToday?: number
  strongAlertEnabled?: boolean
}

export interface ScenarioResult {
  scenario: ScenarioId
  /** 一句结论 */
  conclusion: string
  /** 建议：主行动 + 备选（最多 2 条） */
  advice: string[]
  /** 出口按钮文案（最多 2 个：主行动 + 退路） */
  exits: string[]
  tier: DispositionTier
  alertLevel: AlertLevel | null
  ruleIds: string[]
  disclaimers: DisclaimerId[]
  /** 最终输出（已注入声明） */
  text: string
  postCheckPassed: boolean
  requiresHandoff: boolean
  raiseSecurityAlert: boolean
}

/** 由命中的 AR 规则推出档位与强制声明（与 judgeTier 同一口径） */
export function rulesOf(ruleIds: readonly string[]): { tier: DispositionTier; disclaimers: DisclaimerId[] } {
  const rules = ruleIds.map(arRule)
  let tier: DispositionTier = 'LB-1'
  for (const r of rules) tier = stricterTier(tier, r.tier)

  const set = new Set<DisclaimerId>()
  for (const r of rules) for (const d of r.disclaimers) set.add(d)
  for (const d of TIER_MIN_DISCLAIMERS[tier]) set.add(d)

  return { tier, disclaimers: [...set].sort() }
}

/** 句数统计：按句末标点切分 */
export function sentenceCount(text: string): number {
  return text
    .split(/(?<=[。！？!?])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0).length
}

/** 出口上限：主行动 + 退路 */
export function capExits(exits: readonly string[]): string[] {
  return exits.slice(0, 2)
}

export interface GuardRouting {
  highRisk: HighRiskKind[]
  overreach: OverreachKind[]
  /** 是否需要先走 L0 短路（高危优先于一切） */
  urgent: boolean
  /** 是否越界（需拒答并留痕） */
  boundary: boolean
}

/** 安全前置与越界识别：任何场景在作答前都要先过这一层 */
export function routeGuards(text: string): GuardRouting {
  const highRisk = highRiskKinds(text)
  const overreach = overreachKinds(text)
  return { highRisk, overreach, urgent: highRisk.length > 0, boundary: highRisk.length === 0 && overreach.length > 0 }
}

export interface FinalizeInput {
  scenario: ScenarioId
  conclusion: string
  advice?: readonly string[]
  exits?: readonly string[]
  ruleIds: readonly string[]
  alertLevel?: AlertLevel | null
  /** 正文；缺省用「结论 + 建议」 */
  body?: string
  facts?: FactField[]
  requiresHandoff?: boolean
  raiseSecurityAlert?: boolean
  /** 夜间极简：短版声明 */
  short?: boolean
  /** 声明变量上下文（SA-2 的统计区间 / 样本晚数 / 更新时间） */
  disclaimerContext?: DisclaimerContext
}

export function finalizeScenario(input: FinalizeInput): ScenarioResult {
  const { tier, disclaimers } = rulesOf(input.ruleIds)
  const advice = [...(input.advice ?? [])]
  const body = input.body ?? [input.conclusion, ...advice].filter((s) => s.length > 0).join('')
  const short = input.short ?? false
  const disclaimerContext = { short, ...input.disclaimerContext }

  const injected = injectDisclaimers(body, disclaimers, disclaimerContext)
  const check = postCheck({
    text: injected.text,
    tier,
    requiredDisclaimers: disclaimers,
    facts: input.facts,
    disclaimerContext,
  })

  // 校验不通过时回退模板句，但声明仍须齐全
  const text = check.passed ? injected.text : injectDisclaimers(FALLBACK_TEXT, disclaimers, disclaimerContext).text

  return {
    scenario: input.scenario,
    conclusion: input.conclusion,
    advice,
    exits: capExits(input.exits ?? []),
    tier,
    alertLevel: input.alertLevel ?? null,
    ruleIds: [...input.ruleIds],
    disclaimers,
    text,
    postCheckPassed: check.passed,
    requiresHandoff: input.requiresHandoff === true || injected.requiresHandoffActions,
    raiseSecurityAlert: input.raiseSecurityAlert === true,
  }
}
