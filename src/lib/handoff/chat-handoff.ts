/**
 * 对话主链路触发转人工时的工单草稿落库（AC-15 / AC-29）。
 * 只生成 pending_confirm 草稿，不自动提交。
 */

import type { Db } from '@/lib/db/client'
import type { ChatData, ChatTurnOutput } from '@/lib/agent/chat-turn'
import { buildHandoffContext } from '@/lib/handoff/context'
import { handoffEntryFor } from '@/lib/handoff/entry'
import { lapseTicketMeta } from '@/lib/scenarios/bb5-lapse'
import { createDraft, type StoredHandoff } from '@/lib/handoff/store'
import { slaFor } from '@/lib/handoff/sla'

export interface ChatHandoffResult {
  ticket: StoredHandoff
  merged: boolean
  notice: string
}

export async function persistChatHandoff(
  db: Db,
  input: { out: ChatTurnOutput; sessionId: string; text: string; data: ChatData | null; at?: Date },
): Promise<ChatHandoffResult | null> {
  if (!input.out.requiresHandoff) return null

  const lapseMeta = input.out.lapse
    ? lapseTicketMeta({ careSent: input.out.lapse.careSent, outreachBlocked: input.out.lapse.outreachBlocked })
    : null
  const entry = lapseMeta ?? handoffEntryFor({
    scenario: input.out.scenario,
    tier: input.out.tier,
    text: input.text,
  })
  const turns = input.out.session.context.turns
  const nights = (input.data?.nights ?? []).map((n) => ({
    nightDate: n.nightDate,
    usageMinutes: n.usageMinutes,
    ahi: n.ahi,
    leakP95: n.leakP95,
    quality: n.quality,
  }))
  const interventions = turns
    .slice(0, -1)
    .filter((t) => t.role === 'assistant')
    .slice(-2)
    .map((t) => t.content.slice(0, 80))
  const context = buildHandoffContext({
    sessionId: input.sessionId,
    trigger: entry.trigger,
    topic: entry.topic,
    messages: turns.map((t) => ({ role: t.role, content: t.content, at: t.at })),
    nights,
    device: input.data?.deviceModel
      ? { model: input.data.deviceModel, firmware: input.data.deviceFirmware ?? 'unknown' }
      : null,
    tier: input.out.tier ?? 'LB-1',
    hitRuleIds: input.out.ruleIds,
    disclaimerIds: input.out.disclaimers,
    aiActions: lapseMeta
      ? lapseMeta.aiActions
      : ['已完成规则判定并给出回答', '已展示转人工入口'],
    userRejections: input.out.lapse?.outreachBlocked ? ['用户明确拒绝沟通'] : [],
    emotionalFlag: false,
    plan: null,
    lapse: input.out.lapse
      ? {
          signal: input.out.lapse.signal,
          blockerGuess: input.out.lapse.blockerGuess,
          adherenceCurve: (input.data?.nights ?? []).map((n) => ({
            nightDate: n.nightDate,
            usageMinutes: n.usageMinutes,
            adherenceOk: n.adherenceOk,
          })),
          interventions,
          careSent: input.out.lapse.careSent,
          outreachBlocked: input.out.lapse.outreachBlocked,
        }
      : null,
  })

  const { ticket, merged } = await createDraft(db, {
    sessionId: context.sessionId,
    topic: entry.topic,
    trigger: entry.trigger,
    priority: entry.priority,
    context,
    userExpectation:
      lapseMeta?.userExpectation ??
      (entry.topic === 'urgent_symptom'
        ? '希望尽快获得人工帮助'
        : entry.topic === 'device_pairing'
          ? '希望解决设备配对问题'
          : '希望人工协助处理'),
    recommendedAction: entry.recommendedAction,
    at: input.at,
  })
  return {
    ticket,
    merged,
    notice: merged
      ? `同一议题已合并到人工服务单 ${ticket.id}，确认后才会提交。`
      : `人工服务单草稿 ${ticket.id} 已生成，提交前需要你确认；24 小时未确认自动失效。`,
  }
}

export function chatHandoffView(result: ChatHandoffResult) {
  return {
    id: result.ticket.id,
    status: result.ticket.status,
    topic: result.ticket.topic,
    priority: result.ticket.priority,
    merged: result.merged,
    notice: result.notice,
    sla: slaFor(result.ticket),
  }
}
