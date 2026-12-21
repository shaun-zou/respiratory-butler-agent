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

/**
 * RE-03 提醒强度与频控落库（M2-3；FR-MON-08/09、§7.4）。
 *
 * 用途：跨请求/跨设备的频控计数与去重留痕。一行一次「已触达 / 夜间只落库」，
 * 去重键 `userId|type|nightDate|localDate|window` 唯一，重复与并发请求收敛到同一行。
 * 只落最终动作，不落被档位/预算抑制的过程（那部分由 BE-08 配额服务与埋点承接）；
 * 夜间只落库的行 `decision=recorded`、不计入日预算，次日日间是另一个窗口、可正常触达。
 */
export const reminderDispatchRecords = pgTable(
  'reminder_dispatch_records',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    /** 提醒类型（同类合并与冷却维度）；不做跨用户比较 */
    alertType: text('alert_type').notNull(),
    /** LA-1 ~ LA-4 */
    alertLevel: text('alert_level').notNull(),
    /** 治疗夜 YYYY-MM-DD */
    nightDate: text('night_date').notNull(),
    /** 本地日 YYYY-MM-DD：频控计数窗口的键 */
    localDate: text('local_date').notNull(),
    /** quiet（23:30–07:00）/ daytime */
    window: text('window').notNull(),
    /** low / normal / high：判定时的强度档位 */
    intensity: text('intensity').notNull(),
    /** delivered（已触达）/ recorded（夜间只落库）/ missing（输入缺失只留痕） */
    decision: text('decision').notNull(),
    /**
     * 抑制原因（RE-03 复核 P2-1）：delivered 行为 null；recorded 行给出 silent / not_penetrable；
     * missing 行给出 missing。重放直接回放该原因，不按 decision 猜。
     */
    suppressReason: text('suppress_reason'),
    /** userId|type|nightDate|localDate|window（缺失时间时没有键，按不留痕处理） */
    dedupeKey: text('dedupe_key').notNull(),
    /** 触达渠道；夜间只落库的 recorded 行为空数组 */
    channels: jsonb('channels').$type<string[]>().notNull().default([]),
    /** 判定时的规则版本（与 audit_logs.rule_version 同源） */
    ruleVersion: text('rule_version').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 同一用户同一类型同一治疗夜同一窗口只允许 1 行：并发请求由唯一索引兜底
    uniqueIndex('reminder_dispatch_dedupe').on(t.dedupeKey),
    index('reminder_dispatch_user_day').on(t.userId, t.localDate),
  ],
)

/**
 * RE-03 配额槽位（M2-3 复核 P1-2）：按 `userId + localDate + slotKind + slotNo` 抢占。
 *
 * 并发不同键时，唯一的计数方案不再是「先查再写」（会双发），而是让数据库唯一约束决定胜负：
 * 非安全类槽位 1..dailyCap、LA-4 槽位 1..urgentPenetrationDailyMax；抢占失败即抑制。
 * 槽位只在 `decision=delivered` 时写入，与 `reminder_dispatch_records` 在同一事务内提交，
 * 因此「已触达条数」= 槽位数 = 落库的 delivered 行数，三者口径一致。
 */
export const reminderQuotaSlots = pgTable(
  'reminder_quota_slots',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    localDate: text('local_date').notNull(),
    /** non_safety（非安全类日预算）/ urgent（LA-4 穿透） */
    slotKind: text('slot_kind').notNull(),
    /** 从 1 开始的槽位号，上限由 thresholds 决定 */
    slotNo: integer('slot_no').notNull(),
    /** 占用该槽位的去重键（输入缺失时为 null），用于回溯是谁用掉了配额 */
    dedupeKey: text('dedupe_key'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('reminder_quota_slot_unique').on(t.userId, t.localDate, t.slotKind, t.slotNo),
    index('reminder_quota_slot_user_day').on(t.userId, t.localDate),
  ],
)

/** 慢病域合并症标签码（FR-CHR-01：高血压、糖尿病、肥胖、COPD、心衰、房颤） */
export const CHRONIC_TAG_CODES = [
  'hypertension',
  'diabetes',
  'obesity',
  'copd',
  'heart_failure',
  'atrial_fibrillation',
] as const
export type ChronicTagCode = (typeof CHRONIC_TAG_CODES)[number]

/** 标签状态：候选不参与风险分层（FD-54），否认保留留痕（不删行） */
export const CHRONIC_TAG_STATUSES = ['candidate', 'confirmed', 'rejected'] as const
export type ChronicTagStatus = (typeof CHRONIC_TAG_STATUSES)[number]

/** 标签来源：用户自述 / 复诊材料回填 / 授权第三方 / 佩戴满 90 天规则 */
export const CHRONIC_TAG_SOURCES = [
  'self_report',
  'visit_backfill',
  'third_party',
  'wear_days_rule',
] as const
export type ChronicTagSource = (typeof CHRONIC_TAG_SOURCES)[number]

/** 随访计划状态：冻结用于孕产/术后/急性疾病期（FR-CHR-01 异常分支） */
export const FOLLOW_UP_PLAN_STATUSES = ['active', 'paused', 'frozen', 'ended'] as const
export type FollowUpPlanStatus = (typeof FOLLOW_UP_PLAN_STATUSES)[number]

/** 责任方：Agent 自管 / 服务商 / 医院（医院项只提醒与备料，不代执行） */
export const FOLLOW_UP_OWNERS = ['agent', 'provider', 'hospital'] as const
export type FollowUpOwner = (typeof FOLLOW_UP_OWNERS)[number]

/** 触达方式 */
export const FOLLOW_UP_CHANNELS = ['in_app', 'phone', 'visit'] as const
export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number]

/** 随访内容项（FR-CHR-01 第 3 步） */
export const FOLLOW_UP_CONTENT_ITEMS = [
  'adherence',
  'ahi_vs_baseline',
  'leak',
  'symptoms',
  'medication_adherence',
  'weight',
] as const
export type FollowUpContentItem = (typeof FOLLOW_UP_CONTENT_ITEMS)[number]

/** 风险层级：只服务分层，不输出医学结论；由 RE-04 写入，数据层不计算 */
export const FOLLOW_UP_RISK_TIERS = ['stable', 'attention', 'high_risk'] as const
export type FollowUpRiskTier = (typeof FOLLOW_UP_RISK_TIERS)[number]

/** 随访执行状态 */
export const FOLLOW_UP_RECORD_STATUSES = [
  'pending',
  'completed',
  'expired',
  'declined',
  'aborted',
] as const
export type FollowUpRecordStatus = (typeof FOLLOW_UP_RECORD_STATUSES)[number]

/** 随访小结结构（FR-CHR-03：关键指标变化 / 用户自述 / 需关注项 / 建议动作） */
export interface FollowUpSummary {
  /** 关键指标变化（只放规则引擎给出的描述与样本晚数，不在此处计算） */
  metricChanges?: string[]
  /** 用户自述原文 */
  userStatement?: string | null
  /** 需关注项 */
  concerns?: string[]
  /** 建议动作：自我观察 / 联系服务商 / 建议就医 */
  suggestedActions?: string[]
}

/** 随访回访问答（问题不超过 5 个） */
export interface FollowUpAnswer {
  question: string
  answer: string | null
  answeredAt?: string
}

/**
 * DATA-01 首批：慢病合并症标签（FR-CHR-01）。
 *
 * 一行一个「用户 × 标签」的当前状态，重复导入按唯一键收敛，不产生重复标签。
 * 不含姓名/手机号/证件号/地址等身份字段；`not_diagnosis` 固定为 true，
 * 界面必须标注「来自你的自述/回填，非诊断」。
 */
export const chronicTags = pgTable(
  'chronic_tags',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    /** ChronicTagCode；以 text 存储，便于新增标签码时不改表结构 */
    tag: text('tag').$type<ChronicTagCode>().notNull(),
    status: text('status').$type<ChronicTagStatus>().notNull(),
    source: text('source').$type<ChronicTagSource>().notNull(),
    /** 来源备注（不含身份信息） */
    sourceNote: text('source_note'),
    notDiagnosis: boolean('not_diagnosis').notNull().default(true),
    candidateAt: timestamp('candidate_at', { withTimezone: true }).notNull().defaultNow(),
    /** 确认/否认时刻；候选期为 null */
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('chronic_tag_user_tag').on(t.userId, t.tag),
    index('chronic_tag_user_status').on(t.userId, t.status),
  ],
)

/**
 * DATA-01 首批：随访计划（FR-CHR-01/02）。
 *
 * `planKey` 为「常规追踪 general」或标签码，同一用户同一计划键只有一行；
 * `revision` 在内容变更时 +1，重复写入同一内容不改版本（幂等）。
 * `riskTier` 由 RE-04 写入，本层不计算、不设默认值，避免把未分层写成「稳定」。
 */
export const followUpPlans = pgTable(
  'follow_up_plans',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    /** general 或 ChronicTagCode */
    planKey: text('plan_key').notNull(),
    status: text('status').$type<FollowUpPlanStatus>().notNull().default('active'),
    /** 暂停/冻结原因（如孕产期、术后），不含诊断结论 */
    statusReason: text('status_reason'),
    owner: text('owner').$type<FollowUpOwner>().notNull(),
    channel: text('channel').$type<FollowUpChannel>().notNull(),
    /** 随访周期（天）：由用户确认的计划草案写入，不设默认值（D-7 待确认） */
    cadenceDays: integer('cadence_days').notNull(),
    contentItems: jsonb('content_items').$type<FollowUpContentItem[]>().notNull().default([]),
    riskTier: text('risk_tier').$type<FollowUpRiskTier>(),
    /** 下一随访日 YYYY-MM-DD；未排期为 null，不用空串冒充 */
    nextDueDate: text('next_due_date'),
    revision: integer('revision').notNull().default(1),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    frozenAt: timestamp('frozen_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('follow_up_plan_user_key').on(t.userId, t.planKey),
    index('follow_up_plan_user_status').on(t.userId, t.status),
  ],
)

/**
 * DATA-01 首批：随访执行与小结（FR-CHR-03）。
 *
 * 一行一个「计划 × 到期日」，重复到期只保留一行（幂等）；
 * `dataWindow` 记录本轮引用的治疗夜窗口与可用晚数（14 晚口径来自 M1），
 * 无样本或样本不足时如实记录，不补 0、不写推测值。
 */
export const followUpRecords = pgTable(
  'follow_up_records',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    planId: integer('plan_id').notNull(),
    /** 计划到期日 YYYY-MM-DD */
    dueDate: text('due_date').notNull(),
    status: text('status').$type<FollowUpRecordStatus>().notNull().default('pending'),
    answers: jsonb('answers').$type<FollowUpAnswer[]>().notNull().default([]),
    summary: jsonb('summary').$type<FollowUpSummary | null>(),
    /** 回答前后矛盾 → 不追问第三轮，标注待人工核实 */
    needsManualReview: boolean('needs_manual_review').notNull().default(false),
    /** 高危表述 → 立即中止并转人工 */
    escalated: boolean('escalated').notNull().default(false),
    /** 本轮数据窗摘要（来自 lib/chronic/follow-up-input，不含判定） */
    dataWindow: jsonb('data_window').$type<Record<string, unknown> | null>(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('follow_up_record_plan_due').on(t.planId, t.dueDate),
    index('follow_up_record_user_status').on(t.userId, t.status),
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
