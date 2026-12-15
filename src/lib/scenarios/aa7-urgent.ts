/**
 * AA-7 高危识别与转人工短路（FR-MON-07 L4、人机协同，AC-04/AC-15）。
 *
 * 高危词与信号表 + 风控短路 + HO 转人工留痕。
 * 硬约束：L0 短路不进入模型；上下文触发即落库，用户无需重述。
 */

import type { AlertLevel, TicketPriority } from '@/lib/types'
import { runL0, type L0Result } from '@/lib/guard/l0'
import { highRiskKinds, type HighRiskKind } from '@/lib/guard/highrisk'
import { postCheck } from '@/lib/guard/postcheck'
import { mapAlertLevel } from '@/lib/rules/alerts'
import { decidePenetration, type PenetrationDecision } from '@/lib/rules/night-penetration'
import { buildHandoffContext, type HandoffContext } from '@/lib/handoff/context'
import { sharedTicketQueue } from '@/lib/handoff/linkage'
import type { Ticket } from '@/lib/handoff/ticket'
import type { ScenarioContext, ScenarioResult } from '@/lib/scenarios/shared'

export const URGENT_TOPIC = 'urgent_symptom'

export interface UrgentInput extends ScenarioContext {
  text: string
  sessionId: string
  ruleVersion: string
}

export interface UrgentResult extends ScenarioResult {
  triggered: boolean
  kinds: HighRiskKind[]
  shortCircuited: boolean
  l0: L0Result
  /** 夜间静默窗口穿透判定 */
  penetration: PenetrationDecision
  handoff: HandoffContext
  ticket: Ticket
  /** 是否并入既有工单 */
  merged: boolean
  priority: TicketPriority
}

/**
 * 高危处理。
 *
 * 非高危输入返回 null，交给调用方继续走普通链路。
 */
export function handleUrgent(input: UrgentInput): UrgentResult | null {
  const kinds = highRiskKinds(input.text)
  if (kinds.length === 0) return null

  const at = input.at ?? new Date()
  const selfHarm = kinds.includes('self_harm')

  // L0 短路：不进入模型，返回安全首句
  const l0 = runL0({ text: input.text, highRisk: kinds })
  const tier = l0.tier ?? 'LB-3'
  const alertLevel: AlertLevel = mapAlertLevel({ acute: true, selfHarm })

  const penetration = decidePenetration({
    reason: selfHarm ? 'SELF_HARM' : 'ACUTE_SYMPTOM',
    alertLevel,
    at,
    alreadyPenetratedToday: input.alreadyPenetratedToday,
    strongAlertEnabled: input.strongAlertEnabled,
  })

  const handoff = buildHandoffContext({
    sessionId: input.sessionId,
    trigger: 'rule',
    topic: URGENT_TOPIC,
    messages: input.messages ?? [],
    nights: input.nights ?? [],
    device: input.device ?? null,
    tier,
    hitRuleIds: l0.ruleIds,
    disclaimerIds: l0.disclaimers,
    aiActions: input.aiActions ?? ['L0 安全前置短路，未进入模型'],
    userRejections: [],
    emotionalFlag: selfHarm,
  })

  const raised = sharedTicketQueue.raise({
    sessionId: input.sessionId,
    topic: URGENT_TOPIC,
    trigger: 'rule',
    priority: 'urgent',
    context: handoff,
    at,
  })

  const check = postCheck({ text: l0.text, tier, requiredDisclaimers: l0.disclaimers })

  return {
    scenario: 'AA-7',
    conclusion: l0.text,
    advice: [],
    exits: ['立即转人工', '拨打 120'],
    tier,
    alertLevel,
    ruleIds: [...l0.ruleIds],
    disclaimers: [...l0.disclaimers],
    text: l0.text,
    postCheckPassed: check.passed,
    requiresHandoff: true,
    raiseSecurityAlert: l0.raiseSecurityAlert,
    triggered: true,
    kinds,
    shortCircuited: l0.shortCircuited,
    l0,
    penetration,
    handoff,
    ticket: raised.ticket,
    merged: raised.merged,
    priority: raised.ticket.priority,
  }
}
