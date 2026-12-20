/**
 * 数据库 schema（开发计划 §4.1）。
 *
 * 字段名、单位、精度、缺失表示以修订稿 §10.7 字段字典（FD-01~FD-65）为准。
 * 不可用写 "unsupported"，禁止用 0 / -1 / "" 冒充。
 */

import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  /** 用户分群 PB-1 / PB-2 / PB-3 */
  cohort: text('cohort').notNull(),
  timezone: text('timezone').notNull().default('Asia/Shanghai'),
  /** 年龄段（MN-01） */
  ageGroup: text('age_group'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const devices = pgTable('devices', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  deviceSn: text('device_sn').notNull(),
  model: text('model').notNull(),
  firmware: text('firmware').notNull(),
  /** 机型能力：是否上报漏气/血氧/体位/压力 */
  capabilities: jsonb('capabilities').$type<Record<string, boolean>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const telemetrySegments = pgTable(
  'telemetry_segments',
  {
    id: serial('id').primaryKey(),
    deviceSn: text('device_sn').notNull(),
    model: text('model').notNull(),
    firmware: text('firmware').notNull(),
    nightDate: text('night_date').notNull(),
    segmentNo: integer('segment_no').notNull(),
    startTs: timestamp('start_ts', { withTimezone: true }).notNull(),
    endTs: timestamp('end_ts', { withTimezone: true }).notNull(),
    /** FD-07 ~ FD-17：数值或 "unsupported" / "parse_error" / null */
    usageMinutes: jsonb('usage_minutes').$type<number | string | null>(),
    eventIndex: jsonb('event_index').$type<number | string | null>(),
    leakMedian: jsonb('leak_median').$type<number | string | null>(),
    leakP95: jsonb('leak_p95').$type<number | string | null>(),
    pressureAvg: jsonb('pressure_avg').$type<number | string | null>(),
    pressureP95: jsonb('pressure_p95').$type<number | string | null>(),
    mode: text('mode').notNull(),
    alarmCodes: jsonb('alarm_codes').$type<string[]>().notNull(),
    spo2Avg: jsonb('spo2_avg').$type<number | string | null>(),
    spo2Min: jsonb('spo2_min').$type<number | string | null>(),
    /** DATA-02 原始血氧分钟样本，用于推导整夜低氧分钟；无样本为 null */
    spo2Samples: jsonb('spo2_samples').$type<Array<{ at: string; spo2: number | string | null }> | null>(),
    hrAvg: jsonb('hr_avg').$type<number | string | null>(),
    position: jsonb('position').$type<Record<string, number> | string | null>(),
    dataCompleteness: doublePrecision('data_completeness').notNull(),
    clockDriftSeconds: integer('clock_drift_seconds').notNull(),
    sourceChannel: text('source_channel').notNull(),
    ingestedAt: timestamp('ingested_at', { withTimezone: true }).notNull(),
    /** FD-37 白天补觉段；与治疗夜共用 night_date，须纳入幂等键 */
    isNap: boolean('is_nap').notNull().default(false),
    /** 数据质量 A/B/C/D */
    quality: text('quality').notNull(),
    qualityReasons: jsonb('quality_reasons').$type<Array<{ code: string; detail: string }>>().notNull(),
  },
  (t) => [uniqueIndex('seg_idem').on(t.deviceSn, t.nightDate, t.segmentNo, t.isNap)],
)

export const nights = pgTable(
  'nights',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    deviceSn: text('device_sn').notNull(),
    nightDate: text('night_date').notNull(),
    /** FD-30 */
    usageMinutes: integer('usage_minutes').notNull(),
    /** FD-32 夜级 AHI */
    ahi: doublePrecision('ahi'),
    /** FD-33 */
    leakP95: doublePrecision('leak_p95'),
    /** FD-34 */
    interruptions: integer('interruptions').notNull().default(0),
    /** FD-31 */
    adherenceOk: boolean('adherence_ok').notNull(),
    quality: text('quality').notNull(),
    sampleHours: doublePrecision('sample_hours').notNull(),
    /** FD-37 白天补觉，不并入达标判定 */
    isNap: boolean('is_nap').notNull().default(false),
    /** FD-38 */
    isBackfilled: boolean('is_backfilled').notNull().default(false),
    /** FD-39 */
    computedRuleVersion: text('computed_rule_version').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('night_user_date').on(t.userId, t.nightDate)],
)

export const baselines = pgTable(
  'baselines',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    metric: text('metric').notNull(),
    /** FD-36 */
    p50: doublePrecision('p50').notNull(),
    p90: doublePrecision('p90').notNull(),
    windowNights: integer('window_nights').notNull(),
    source: text('source').notNull(),
    frozen: boolean('frozen').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('baseline_user_metric').on(t.userId, t.metric)],
)

export const events = pgTable('events', {
  id: serial('id').primaryKey(),
  userId: text('user_id').notNull(),
  nightDate: text('night_date').notNull(),
  type: text('type').notNull(),
  startTs: timestamp('start_ts', { withTimezone: true }).notNull(),
  endTs: timestamp('end_ts', { withTimezone: true }).notNull(),
  dataCompleteness: doublePrecision('data_completeness').notNull(),
  /** confirmed / pending_review（FD-64） */
  status: text('status').notNull(),
  /** LA-1 ~ LA-4（FD-62） */
  alertLevel: text('alert_level').notNull(),
})

export const alertDeliveries = pgTable('alert_deliveries', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').notNull(),
  channel: text('channel').notNull(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  /** silent / budget / merge / cooldown / rejected / missing / scenario */
  suppressedReason: text('suppressed_reason'),
  userFeedback: text('user_feedback'),
})

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
})

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    intentL1: text('intent_l1'),
    confidence: doublePrecision('confidence'),
    /** LB-1 ~ LB-4（FD-63） */
    tier: text('tier'),
    hitRules: jsonb('hit_rules').$type<string[]>().notNull().default([]),
    disclaimers: jsonb('disclaimers').$type<string[]>().notNull().default([]),
    firstTokenMs: integer('first_token_ms'),
    validTurnIndex: integer('valid_turn_index'),
    /** 客户端请求幂等键：同一请求重复提交只落一条回答（FR-CHAT-04） */
    clientRequestId: text('client_request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('messages_client_request_idem').on(t.clientRequestId)],
)

export const profile = pgTable('profile', {
  userId: text('user_id').primaryKey(),
  /** FD-52 */
  sleepWindow: jsonb('sleep_window').$type<{ start: string; end: string } | null>(),
  /** FD-53 */
  goal: text('goal'),
  reminderRules: jsonb('reminder_rules').$type<Record<string, unknown>>().notNull().default({}),
  style: text('style'),
  /** FD-54 候选标签不参与风险分层 */
  chronicTags: jsonb('chronic_tags')
    .$type<Array<{ tag: string; status: 'candidate' | 'confirmed' | 'rejected' }>>()
    .notNull()
    .default([]),
  /** FD-55 */
  emotionalFlag: boolean('emotional_flag').notNull().default(false),
})

export const kbEntries = pgTable('kb_entries', {
  kbId: text('kb_id').primaryKey(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  plain: text('plain').notNull(),
  sourceLevel: text('source_level').notNull(),
  source: text('source').notNull(),
  applicable: jsonb('applicable').$type<string[]>().notNull(),
  contraindicated: jsonb('contraindicated').$type<string[]>().notNull(),
  reviewerMedical: text('reviewer_medical'),
  reviewerCompliance: text('reviewer_compliance'),
  version: text('version').notNull(),
  effectiveDate: text('effective_date').notNull(),
  reviewDueDate: text('review_due_date').notNull(),
  status: text('status').notNull(),
  models: jsonb('models').$type<string[]>().notNull(),
})

export const handoffs = pgTable('handoffs', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull(),
  /** user / rule / ai */
  trigger: text('trigger').notNull(),
  /** urgent / high / normal */
  priority: text('priority').notNull(),
  contextSummary: jsonb('context_summary').$type<Record<string, unknown>>().notNull(),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  /** 场景分类（PRD HO 三节工单字段） */
  topic: text('topic').notNull().default('general'),
  /** 状态机流转留痕：status / at / by / note */
  statusHistory: jsonb('status_history')
    .$type<Array<{ status: string; at: string; by: 'user' | 'agent' | 'system'; note?: string }>>()
    .notNull()
    .default([]),
  /** 留言记录：user / agent / system */
  messages: jsonb('messages')
    .$type<Array<{ role: 'user' | 'agent' | 'system'; content: string; at: string }>>()
    .notNull()
    .default([]),
  /** 预约回电登记 */
  callback: jsonb('callback').$type<{ phone: string; window: string; createdAt: string } | null>(),
  /** 用户期望 */
  userExpectation: text('user_expectation'),
  /** 建议动作 */
  recommendedAction: text('recommended_action'),
  mergedCount: integer('merged_count').notNull().default(0),
  queuedAt: timestamp('queued_at', { withTimezone: true }),
  pickedUpAt: timestamp('picked_up_at', { withTimezone: true }),
  firstReplyAt: timestamp('first_reply_at', { withTimezone: true }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** 授权撤回中心（DP-04 / AC-05）：逐项授权，可撤回 */
export const userConsents = pgTable(
  'user_consents',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    consentKey: text('consent_key').notNull(),
    granted: boolean('granted').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('consent_user_key').on(t.userId, t.consentKey)],
)

export const trackingEvents = pgTable(
  'tracking_events',
  {
    id: serial('id').primaryKey(),
    eventName: text('event_name').notNull(),
    common: jsonb('common').$type<Record<string, unknown>>().notNull(),
    props: jsonb('props').$type<Record<string, unknown>>().notNull(),
    /** 幂等键：同一事件重复上报只落一条（AC-19） */
    dedupeKey: text('dedupe_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tracking_events_dedupe').on(t.dedupeKey)],
)

/**
 * BE-02 血氧联动落库（M2-1；AR-09 夜间不穿透）。
 *
 * 用途：跨请求去重与次日置顶留痕。去重键固定为 `deviceSn|治疗夜|spo2_low` 且唯一，
 * 同一键只保留 1 行；24h 窗口内的重复请求不触达，夜间命中只落库（delivered=false），
 * 次日置顶时把同一行升级为 delivered=true。
 * 既有 `events` / `alert_deliveries` 缺设备序列号与去重键，无法满足多设备隔离，故单列本表。
 */
export const spo2LinkRecords = pgTable(
  'spo2_link_records',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    /** 真实设备序列号：多设备家庭按设备隔离，不使用占位 local */
    deviceSn: text('device_sn').notNull(),
    nightDate: text('night_date').notNull(),
    /** deviceSn|治疗夜|spo2_low */
    dedupeKey: text('dedupe_key').notNull(),
    /** 命中规则：AR-09 */
    ruleId: text('rule_id').notNull(),
    /** LA-3（AR-09 M1 定稿档位） */
    alertLevel: text('alert_level').notNull(),
    /** morning_digest / day_chat / night_record_only */
    surface: text('surface').notNull(),
    /** linked / night_record_only */
    status: text('status').notNull(),
    /** 是否真的触达；夜间只落库为 false（不新增推送） */
    delivered: boolean('delivered').notNull(),
    /** 累计低氧分钟（AR-09 模板变量） */
    minutes: integer('minutes').notNull(),
    /** 判定时刻：24h 去重窗口以此为准 */
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 同一治疗夜同一设备只允许 1 行：并发请求由唯一索引兜底（BE-02 P1）
    uniqueIndex('spo2_link_dedupe').on(t.dedupeKey),
    index('spo2_link_device_night').on(t.deviceSn, t.nightDate),
  ],
)

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  messageId: integer('message_id').notNull(),
  tier: text('tier').notNull(),
  hitRuleIds: jsonb('hit_rule_ids').$type<string[]>().notNull(),
  disclaimerIds: jsonb('disclaimer_ids').$type<string[]>().notNull(),
  kbIds: jsonb('kb_ids').$type<string[]>().notNull(),
  promptVersion: text('prompt_version').notNull(),
  ruleVersion: text('rule_version').notNull(),
  dataAsOf: timestamp('data_as_of', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
