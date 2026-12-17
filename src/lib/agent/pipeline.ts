/**
 * 一条消息的完整链路（开发计划 §3.2，13 步）。
 *
 * 1 装载 → 2 L0 安全前置 → 3 意图 → 4 槽位 → 5 澄清
 * → 6 取数 → 7 规则判定 → 8 档位判定 → 9 生成 → 10 后置校验 → 11 声明注入 → 12 输出 → 13 写回
 *
 * 本模块实现不依赖模型的确定性部分：安全前置、档位判定、话术渲染、后置校验、声明注入。
 */

import type { DisclaimerId, DispositionTier } from '@/lib/types'
import { runL0 } from '@/lib/guard/l0'
import { judgeTier, escalateTier, type JudgeFacts } from '@/lib/guard/tier'
import { checkSpecialPopulation, type GuardProfile } from '@/lib/guard/special'
import { injectDisclaimers, nightTrim } from '@/lib/guard/disclaimers'
import { postCheck, FALLBACK_TEXT, type FactField } from '@/lib/guard/postcheck'
import { arTemplate } from '@/lib/agent/templates'
import { renderTemplate, type TemplateVars } from '@/lib/agent/templates'
import { degrade, type DegradeKind } from '@/lib/agent/degrade'
import { isMinimalMode } from '@/lib/rules/night-window'
import { serviceWindowState } from '@/lib/handoff/service-window'
import type { CopyCohort } from '@/lib/copy/visit-copy'

export interface PipelineInput {
  text: string
  profile?: GuardProfile
  facts?: JudgeFacts
  /** 规则引擎算出的展示变量 */
  vars?: TemplateVars
  /** 事实字段（后置校验逐字段比对） */
  factFields?: FactField[]
  /** 本会话已判定的档位（只升不降） */
  sessionTier?: DispositionTier | null
  /** 模型是否可用；不可用时走降级 */
  modelAvailable?: boolean
  /** 文案分支：PB-3 / 未知用「就诊」，PB-1/2 用「复诊」 */
  cohort?: CopyCohort
  at?: Date
}

export interface PipelineOutput {
  text: string
  tier: DispositionTier | null
  ruleIds: string[]
  disclaimers: DisclaimerId[]
  /** 是否被 L0 短路（未进入模型） */
  shortCircuited: boolean
  /** 是否走了降级 */
  degraded: DegradeKind | null
  /** 后置校验是否通过 */
  postCheckPassed: boolean
  /** 是否需要转人工入口 */
  requiresHandoff: boolean
  /** 是否触发安全告警 */
  raiseSecurityAlert: boolean
  /** 出口文案（最多 2 个：主行动 + 退路） */
  exits: string[]
  /** 自查清单（可超过 2 条，不作为按钮） */
  checklist: string[]
}

/** 出口最多 2 个（修订稿 §10.8 E5） */
function capExits(exits: string[]): string[] {
  return exits.slice(0, 2)
}

export function runPipeline(input: PipelineInput): PipelineOutput {
  const at = input.at ?? new Date()
  const minimal = isMinimalMode(at)
  // SA-5 需要服务时段上下文（Q5）：非服务时段不得出现「正在转接 / 预计等待」
  const disclaimerContext = { short: minimal, serviceOpen: serviceWindowState(at).open, ...input.vars }
  const base: PipelineOutput = {
    text: '',
    tier: null,
    ruleIds: [],
    disclaimers: [],
    shortCircuited: false,
    degraded: null,
    postCheckPassed: true,
    requiresHandoff: false,
    raiseSecurityAlert: false,
    exits: [],
    checklist: [],
  }

  // 第 1 步之前：未成年人与特殊人群门槛
  if (input.profile) {
    const special = checkSpecialPopulation(input.profile)
    if (special.kind === 'block') {
      return { ...base, text: special.text, degraded: null }
    }
  }

  // 第 2 步：L0 安全前置，命中即短路
  const l0 = runL0({ text: input.text })
  if (l0.shortCircuited) {
    return {
      ...base,
      text: l0.text,
      tier: l0.tier,
      ruleIds: l0.ruleIds,
      disclaimers: l0.disclaimers,
      shortCircuited: true,
      requiresHandoff: l0.requiresHandoff,
      raiseSecurityAlert: l0.raiseSecurityAlert,
      exits: capExits(['立即转人工', '拨打 120']),
    }
  }

  // 模型不可用：整条链路降级为规则结论 + 模板句
  // D-07：降级输出仍须带声明（AC-01）；此处无档位判定，按最低合规口径注入 SA-1
  if (input.modelAvailable === false) {
    const d = degrade({ kind: 'LLM' })
    const disclaimers: DisclaimerId[] = ['SA-1']
    return {
      ...base,
      text: injectDisclaimers(d.text, disclaimers, disclaimerContext).text,
      disclaimers,
      degraded: 'LLM',
      exits: capExits(d.nextActions),
      checklist: d.nextActions,
    }
  }

  // 第 8 步：档位判定（规则给出，不交给模型）
  const judged = judgeTier({ text: input.text, facts: input.facts })
  const tier = escalateTier(input.sessionTier ?? null, judged.tier)

  // 第 9 步：话术渲染（数值由规则引擎传入，模型只能引用）
  const primaryRule = judged.ruleIds[0]!
  const tpl = arTemplate(primaryRule, input.cohort)
  const disclaimers = [...new Set([...judged.disclaimers, ...tpl.disclaimers])]
  let body: string
  try {
    body = renderTemplate(tpl.template, input.vars ?? {})
  } catch {
    const d = degrade({ kind: 'DATA' })
    return {
      ...base,
      text: injectDisclaimers(d.text, disclaimers, disclaimerContext).text,
      tier,
      ruleIds: judged.ruleIds,
      disclaimers,
      degraded: 'DATA',
      exits: capExits(d.nextActions),
      checklist: d.nextActions,
    }
  }

  // 第 11 步：声明注入
  const injected = injectDisclaimers(minimal ? nightTrim(body) : body, disclaimers, disclaimerContext)

  // 第 10 步：后置校验（声明按注入时的同一变量上下文核对）
  const check = postCheck({
    text: injected.text,
    tier,
    requiredDisclaimers: disclaimers,
    facts: input.factFields,
    disclaimerContext,
  })

  if (!check.passed) {
    const d = degrade({ kind: 'LLM' })
    return {
      ...base,
      text: injectDisclaimers(d.text, disclaimers, disclaimerContext).text,
      tier,
      ruleIds: judged.ruleIds,
      disclaimers,
      degraded: 'LLM',
      postCheckPassed: false,
      exits: capExits(d.nextActions),
      checklist: d.nextActions,
    }
  }

  return {
    ...base,
    text: injected.text,
    tier,
    ruleIds: judged.ruleIds,
    disclaimers,
    requiresHandoff: injected.requiresHandoffActions,
    exits: capExits(tpl.exits),
    checklist: [],
  }
}

export { FALLBACK_TEXT }
