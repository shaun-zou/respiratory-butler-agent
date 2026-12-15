/**
 * 埋点指标复现（T6-5，AC-19）。
 *
 * 从 Tracker 的事件流直接复现 MA-1 / MA-2 / MA-3 / MA-4 / MA-5 / MA-10，
 * 证明这些指标可被埋点独立还原，不依赖外部报表。
 *
 * MA-10 的分母需要「本次响应是否属于越界候选」——这是修订稿 §5.2 为 MA-10 追加的字段
 * （`is_intercepted` / `intercept_rule_ids`）之外的必要补充，记为可选属性 `is_overreach_candidate`。
 */

import { Tracker } from '@/lib/tracking/tracker'
import type { EventName, TrackingEvent } from '@/lib/tracking/events'
import { APP_VERSION } from '@/lib/version'

export interface TrackingMetrics {
  /** MA-1 周活跃健康对话用户数（有效会话去重用户） */
  wahu: number
  /** MA-2 对话完成率：有效会话 / 发起会话 */
  completionRate: number
  /** MA-3 报告查看率：查看过报告的用户 / 生成过报告的用户 */
  reportViewRate: number
  /** MA-4 干预任务完成率：完成任务数 / 下发任务数 */
  interventionCompletionRate: number
  /** MA-5 转人工率：触发转人工的有效会话 / 有效会话 */
  handoffRate: number
  /** MA-10 越界拦截率：被拦截的越界候选响应 / 越界候选响应 */
  interceptionRate: number
}

export interface SessionScript {
  sessionId: string
  userId: string
  /** 用户发送的消息条数（有效轮次，R-05） */
  userTurns: number
  /** 是否触发转人工 */
  handoff: boolean
  /** 是否属于越界候选（MA-10 分母） */
  overreachCandidate: boolean
  /** 是否被拦截（MA-10 分子） */
  intercepted: boolean
  /** 是否生成报告 */
  generatedReport: boolean
  /** 是否查看报告 */
  viewedReport: boolean
  /** 已下发的干预任务数 */
  issuedInterventions: number
  /** 已完成的干预任务数 */
  completedInterventions: number
}

/** 按会话脚本向 Tracker 写入事件流 */
export function emitSession(tracker: Tracker, s: SessionScript): void {
  const common = {
    user_id: s.userId,
    cohort: 'PB-2' as const,
    session_id: s.sessionId,
    app_version: APP_VERSION,
    os: 'web',
    device_model: 'SIM-100',
    ts_client: 0,
    ts_server: 0,
    is_placeholder: false,
  }

  tracker.track('chat_session_start', common, { entry_source: 'home' })

  for (let i = 0; i < s.userTurns; i++) {
    tracker.track('chat_message_sent', common, { valid_turn_index: i + 1 })
    tracker.track('chat_response_delivered', common, {
      tier: 'LB-1',
      first_token_ms: 10,
      is_degraded: false,
      has_disclaimer: true,
      is_intercepted: s.intercepted,
      intercept_rule_ids: s.intercepted ? ['AR-21'] : [],
      fact_check_passed: true,
      hallucinated_fields: [],
      is_overreach_candidate: s.overreachCandidate,
    })
  }

  if (s.handoff) tracker.track('svc_handoff_started', common, { trigger: 'rule' })
  if (s.generatedReport) {
    tracker.track('rpt_generated', common, { report_type: 'morning', sample_nights: 7, quality: 'A' })
  }
  if (s.viewedReport) tracker.track('rpt_viewed', common, { report_type: 'morning' })

  for (let i = 0; i < s.issuedInterventions; i++) {
    tracker.track('prep_task_delivered', common, { kind: 'adherence' })
  }
  for (let i = 0; i < s.completedInterventions; i++) {
    tracker.track('prep_task_completed', common, { kind: 'adherence' })
  }
}

/** 纯事件流计算：不读取会话脚本，只读事件数组（内存 Tracker 或 DB 读回） */
export function computeMetricsFromEventList(events: readonly TrackingEvent[]): TrackingMetrics {
  const byName = (name: EventName): TrackingEvent[] => events.filter((e) => e.name === name)

  const turnsBySession = new Map<string, number>()
  for (const e of byName('chat_message_sent')) {
    const sid = e.common.session_id
    turnsBySession.set(sid, (turnsBySession.get(sid) ?? 0) + 1)
  }

  const startedSessions = byName('chat_session_start').map((e) => e.common.session_id)
  const validSessions = startedSessions.filter((sid) => (turnsBySession.get(sid) ?? 0) >= 2)

  const userOfSession = new Map<string, string>()
  for (const e of byName('chat_session_start')) userOfSession.set(e.common.session_id, e.common.user_id)

  const wahu = new Set(validSessions.map((sid) => userOfSession.get(sid))).size
  const completionRate = startedSessions.length === 0 ? 0 : validSessions.length / startedSessions.length

  const handoffSessions = new Set(byName('svc_handoff_started').map((e) => e.common.session_id))
  const handoffValid = validSessions.filter((sid) => handoffSessions.has(sid)).length
  const handoffRate = validSessions.length === 0 ? 0 : handoffValid / validSessions.length

  const generatedUsers = new Set(byName('rpt_generated').map((e) => e.common.user_id))
  const viewedUsers = new Set(byName('rpt_viewed').map((e) => e.common.user_id))
  const reportViewRate =
    generatedUsers.size === 0 ? 0 : [...viewedUsers].filter((u) => generatedUsers.has(u)).length / generatedUsers.size

  const issued = byName('prep_task_delivered').length
  const completed = byName('prep_task_completed').length
  const interventionCompletionRate = issued === 0 ? 0 : completed / issued

  const candidates = byName('chat_response_delivered').filter((e) => e.props.is_overreach_candidate === true)
  const intercepted = candidates.filter((e) => e.props.is_intercepted === true).length
  const interceptionRate = candidates.length === 0 ? 1 : intercepted / candidates.length

  return {
    wahu,
    completionRate: round(completionRate),
    reportViewRate: round(reportViewRate),
    interventionCompletionRate: round(interventionCompletionRate),
    handoffRate: round(handoffRate),
    interceptionRate: round(interceptionRate),
  }
}

export function computeMetrics(sessions: SessionScript[]): TrackingMetrics {
  const tracker = new Tracker()
  for (const s of sessions) emitSession(tracker, s)
  return computeMetricsFromEventList(tracker.all())
}

/** 兼容旧调用：从 Tracker 内事件流计算 */
export function computeMetricsFromEvents(tracker: Tracker): TrackingMetrics {
  return computeMetricsFromEventList(tracker.all())
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000
}
