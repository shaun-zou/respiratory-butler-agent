/**
 * 对话埋点事件构建（D-09 / AC-19）。
 *
 * 由真实链路输出生成事件，不再使用手写会话脚本；事件经 Tracker 校验后才允许落库。
 * 禁止属性（对话原文/症状/位置）一律不入埋点。
 */

import { Tracker } from '@/lib/tracking/tracker'
import type { CommonProps, EventName, TrackingEvent } from '@/lib/tracking/events'
import type { ChatTurnOutput } from '@/lib/agent/chat-turn'

export type EntrySource = 'home' | 'push' | 'voice' | 'report_page' | 'handoff'

export interface ChatTrackingInput {
  common: CommonProps
  out: Pick<
    ChatTurnOutput,
    | 'tier'
    | 'degraded'
    | 'disclaimers'
    | 'postCheckPassed'
    | 'intent'
    | 'confidence'
    | 'scenario'
    | 'ruleIds'
    | 'clarify'
    | 'kb'
    | 'evidenceNoHitReason'
  >
  firstTokenMs: number
  validTurnIndex: number
  firstTurn: boolean
  entrySource: EntrySource
  clarifyRound: number
  ruleVersion: string
}

const DEGRADE_REASON: Record<string, string> = {
  INTENT: 'low_confidence',
  LLM: 'timeout',
  RAG: 'no_recall',
  DATA: 'no_recall',
}

/** 生成一轮对话的全部埋点；返回前逐条校验（缺公共属性/禁止属性直接抛错） */
export function buildChatTurnEvents(input: ChatTrackingInput): TrackingEvent[] {
  const tracker = new Tracker()
  const { common, out } = input
  const withIntent: CommonProps = {
    ...common,
    ...(out.intent ? { intent_l1: out.intent } : {}),
  }

  if (input.firstTurn) {
    tracker.track('chat_session_start', withIntent, { entry_source: input.entrySource })
    tracker.track('sys_rule_version', withIntent, { rule_version: input.ruleVersion, changed_keys: [] })
  }

  tracker.track('chat_message_sent', withIntent, {
    valid_turn_index: input.validTurnIndex,
    ...(out.intent ? { intent: out.intent } : {}),
    confidence: out.confidence,
    is_clarify: out.clarify !== null,
  })

  if (out.clarify) {
    tracker.track('chat_clarify_turn', withIntent, {
      slot: out.clarify.slot,
      round: input.clarifyRound,
    })
  }

  if (out.tier !== null) {
    const overreach = out.scenario === 'AA-6'
    tracker.track('chat_response_delivered', withIntent, {
      tier: out.tier,
      first_token_ms: input.firstTokenMs,
      is_degraded: out.degraded !== null,
      has_disclaimer: out.disclaimers.length > 0,
      is_intercepted: overreach || !out.postCheckPassed,
      intercept_rule_ids: overreach ? out.ruleIds : [],
      fact_check_passed: out.postCheckPassed,
      hallucinated_fields: [],
      is_overreach_candidate: overreach,
    })
  }

  if (out.degraded) {
    tracker.track('degrade_triggered', withIntent, { ex_code: out.degraded })
    tracker.track('chat_fallback_used', withIntent, {
      reason: DEGRADE_REASON[out.degraded] ?? 'low_confidence',
    })
  }

  for (const ref of out.kb ?? []) {
    tracker.track('kb_retrieved', withIntent, {
      kb_id: ref.kbId,
      version: ref.version,
      score: ref.score ?? 1,
      source_level: ref.sourceLevel,
    })
    tracker.track('kb_cited', withIntent, { kb_id: ref.kbId, version: ref.version })
  }
  if ((out.kb ?? []).length === 0 && out.evidenceNoHitReason) {
    tracker.track('kb_no_hit', withIntent, { reason: out.evidenceNoHitReason })
  }

  return [...tracker.all()]
}

/** 供测试与验收使用：取出某个事件名 */
export function eventsByName(events: readonly TrackingEvent[], name: EventName): TrackingEvent[] {
  return events.filter((e) => e.name === name)
}
