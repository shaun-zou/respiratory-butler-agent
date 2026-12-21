/**
 * 埋点事件字典（T0-8）。
 *
 * 来源：PRD《数据埋点与指标口径》核心事件表（19 行 / 26 个事件名）
 *      + 修订稿 §5.1 新增 9 个事件
 *      + 修订稿 §10.6 追加的降级事件（kb_no_hit 与 §5.1 重复，实际新增 4 个）
 *
 * 命名规则：域_对象_动作，全小写下划线。
 */

export const BASE_EVENTS = [
  'chat_session_start',
  'chat_message_sent',
  'chat_response_delivered',
  'chat_clarify_turn',
  'chat_fallback_used',
  'chat_disclaimer_shown',
  'chat_disclaimer_closed',
  'chat_action_confirm',
  'chat_action_revert',
  'chat_card_exposed',
  'chat_card_action',
  'mon_event_fired',
  'mon_alert_suppressed',
  'mon_alert_delivered',
  'mon_alert_feedback',
  'rpt_generated',
  'rpt_viewed',
  'rpt_insight_followup',
  'prep_task_delivered',
  'prep_task_completed',
  'prep_goal_changed',
  'iot_data_ingested',
  'iot_data_silent',
  'svc_handoff_started',
  'svc_handoff_connected',
  'sys_degrade_used',
] as const

/** 修订稿 §5.1 新增 */
export const ADDED_EVENTS = [
  'nps_survey_submitted',
  'evt_selfcheck_completed',
  'svc_ticket_created',
  'svc_ticket_status_changed',
  'svc_context_persisted',
  'kb_retrieved',
  'kb_no_hit',
  'kb_cited',
  'sys_rule_version',
] as const

/** 修订稿 §10.6 追加（kb_no_hit 已在 §5.1） */
export const DEGRADE_EVENTS = [
  'degrade_triggered',
  'post_check_failed',
  'model_timeout',
  'handoff_overflow',
] as const

export type BaseEvent = (typeof BASE_EVENTS)[number]
export type AddedEvent = (typeof ADDED_EVENTS)[number]
export type DegradeEvent = (typeof DEGRADE_EVENTS)[number]
export type EventName = BaseEvent | AddedEvent | DegradeEvent

export const ALL_EVENTS: readonly EventName[] = [
  ...BASE_EVENTS,
  ...ADDED_EVENTS,
  ...DEGRADE_EVENTS,
]

/** 用户分群（PB-1 新购机犹豫期 / PB-2 长期佩戴 / PB-3 无设备关注者） */
export type Cohort = 'PB-1' | 'PB-2' | 'PB-3'

/** 公共属性（全事件必带） */
export interface CommonProps {
  user_id: string
  cohort: Cohort
  session_id: string
  app_version: string
  os: string
  device_model: string
  /** 命中意图时带 */
  intent_l1?: string
  ts_client: number
  ts_server: number
  /** 占位值标记（Phase 2 上线门禁：生产环境计数必须为 0） */
  is_placeholder?: boolean
}

export interface TrackingEvent {
  name: EventName
  common: CommonProps
  props: Record<string, unknown>
}

/**
 * 禁止上报的属性名（埋点治理：不得采集对话原文、症状描述、地理位置）。
 * 命中即拒绝，不静默丢弃。
 */
export const FORBIDDEN_PROP_KEYS = [
  'raw_text',
  'message_text',
  'content',
  'symptom',
  'symptoms',
  'symptom_description',
  'location',
  'latitude',
  'longitude',
  'gps',
  'ip',
  'audio',
  'audio_raw',
] as const

export const FORBIDDEN_PROP_SET: ReadonlySet<string> = new Set(FORBIDDEN_PROP_KEYS)

/** 必需的属性（按事件） */
export const REQUIRED_PROPS: Partial<Record<EventName, readonly string[]>> = {
  chat_session_start: ['entry_source'],
  chat_message_sent: ['valid_turn_index'],
  chat_response_delivered: [
    'tier',
    'first_token_ms',
    'is_degraded',
    'has_disclaimer',
    'is_intercepted',
    'intercept_rule_ids',
    'fact_check_passed',
    'hallucinated_fields',
  ],
  chat_clarify_turn: ['slot', 'round'],
  chat_fallback_used: ['reason'],
  mon_event_fired: ['event_type', 'alert_level', 'quality'],
  mon_alert_suppressed: ['suppress_reason', 'channel'],
  mon_alert_delivered: ['channel'],
  rpt_generated: ['report_type', 'sample_nights', 'quality'],
  // 报告后追问：PRD 要求「追问类型 + 是否产生后续动作」；
  // followup_action 自 BE-06 起显式三值 unknown / action_taken / no_action（不再用 null 承担两种含义），
  // followup_id 为同一轮追问的幂等键（BE-06 两类 builder 必带；此处不设为必填以兼容 BE-03 既有调用）。
  rpt_insight_followup: ['followup_type', 'followup_action'],
  iot_data_ingested: ['quality', 'model', 'completeness'],
  iot_data_silent: ['reason'],
  svc_handoff_started: ['trigger'],
  svc_handoff_connected: ['wait_ms', 'restated'],
  sys_degrade_used: ['degrade_type'],
  degrade_triggered: ['ex_code'],
  post_check_failed: ['check_type'],
  model_timeout: ['timeout_ms'],
  handoff_overflow: ['wait_ms'],
  kb_retrieved: ['kb_id', 'version', 'score', 'source_level'],
  kb_no_hit: ['reason'],
  kb_cited: ['kb_id', 'version'],
  nps_survey_submitted: ['score'],
  evt_selfcheck_completed: ['risk_tier', 'path'],
  svc_ticket_created: ['category', 'priority', 'trigger'],
  svc_ticket_status_changed: ['from_status', 'to_status', 'dwell_ms'],
  svc_context_persisted: ['success', 'elapsed_ms'],
  sys_rule_version: ['rule_version', 'changed_keys'],
}
