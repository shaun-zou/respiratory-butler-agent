/**
 * DATA-01 首批：随访计划与随访执行/小结（FR-CHR-01/02/03）。
 *
 * 本层只做数据存取与状态留痕，不做风险分层、不生成医学结论、不给用药调整建议：
 * - 计划按 (user_id, plan_key) 唯一，重复写入同一内容不改 revision（幂等）；
 * - 计划内容变更时 revision +1，暂停/冻结/结束各自留时间戳，便于回看；
 * - 随访记录按 (plan_id, due_date) 唯一，重复到期只保留一行；
 * - 小结结构与回访问答（≤5 问）只做结构化存储，内容由对话层写入。
 */

import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  CHRONIC_TAG_CODES,
  FOLLOW_UP_CHANNELS,
  FOLLOW_UP_CONTENT_ITEMS,
  FOLLOW_UP_PLAN_STATUSES,
  FOLLOW_UP_RECORD_STATUSES,
  FOLLOW_UP_OWNERS,
  followUpPlans,
  followUpRecords,
  type FollowUpAnswer,
  type FollowUpChannel,
  type FollowUpContentItem,
  type FollowUpOwner,
  type FollowUpPlanStatus,
  type FollowUpRecordStatus,
  type FollowUpSummary,
} from '@/lib/db/schema'

export interface FollowUpPlanInput {
  /** general（常规追踪）或已确认的标签码 */
  planKey: string
  owner: FollowUpOwner
  channel: FollowUpChannel
  /** 随访周期（天）：由用户确认的计划草案写入，本层不设默认值（D-7 待确认） */
  cadenceDays: number
  contentItems: FollowUpContentItem[]
  /** 下一随访日 YYYY-MM-DD；未排期用 null */
  nextDueDate?: string | null
  status?: FollowUpPlanStatus
  statusReason?: string | null
}

export type FollowUpPlanAction = 'inserted' | 'updated' | 'unchanged'

export interface FollowUpPlanRow {
  id: number
  userId: string
  planKey: string
  status: FollowUpPlanStatus
  statusReason: string | null
  owner: FollowUpOwner
  channel: FollowUpChannel
  cadenceDays: number
  contentItems: FollowUpContentItem[]
  riskTier: string | null
  nextDueDate: string | null
  revision: number
  startedAt: Date
  pausedAt: Date | null
  frozenAt: Date | null
  endedAt: Date | null
  updatedAt: Date
}

export interface FollowUpRecordRow {
  id: number
  userId: string
  planId: number
  dueDate: string
  status: FollowUpRecordStatus
  answers: FollowUpAnswer[]
  summary: FollowUpSummary | null
  needsManualReview: boolean
  escalated: boolean
  dataWindow: Record<string, unknown> | null
  completedAt: Date | null
  updatedAt: Date
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function assertDate(value: string, label: string): void {
  if (!DATE_PATTERN.test(value) || Number.isNaN(new Date(`${value}T00:00:00`).getTime())) {
    throw new Error(`${label} 必须是 YYYY-MM-DD：${value}`)
  }
}

function assertPlanKey(value: string): void {
  if (value === 'general') return
  if (!(CHRONIC_TAG_CODES as readonly string[]).includes(value)) {
    throw new Error(`planKey 只能是 general 或慢病标签码：${value}`)
  }
}

function assertPlanInput(input: FollowUpPlanInput): void {
  assertPlanKey(input.planKey)
  if (!(FOLLOW_UP_OWNERS as readonly string[]).includes(input.owner)) {
    throw new Error(`未知的责任方：${input.owner}`)
  }
  if (!(FOLLOW_UP_CHANNELS as readonly string[]).includes(input.channel)) {
    throw new Error(`未知的触达方式：${input.channel}`)
  }
  if (!Number.isInteger(input.cadenceDays) || input.cadenceDays <= 0) {
    throw new Error(`随访周期必须是正整数天：${input.cadenceDays}`)
  }
  if (input.contentItems.length === 0) {
    throw new Error('随访内容项不能为空')
  }
  for (const item of input.contentItems) {
    if (!(FOLLOW_UP_CONTENT_ITEMS as readonly string[]).includes(item)) {
      throw new Error(`未知的随访内容项：${item}`)
    }
  }
  if (input.nextDueDate !== undefined && input.nextDueDate !== null) {
    assertDate(input.nextDueDate, 'nextDueDate')
  }
  if (input.status !== undefined && !(FOLLOW_UP_PLAN_STATUSES as readonly string[]).includes(input.status)) {
    throw new Error(`未知的计划状态：${input.status}`)
  }
}

/** 计划内容签名：用于判断重复写入是否真的改了内容（不改就不升 revision） */
function planSignature(plan: {
  status: FollowUpPlanStatus
  statusReason: string | null
  owner: FollowUpOwner
  channel: FollowUpChannel
  cadenceDays: number
  contentItems: FollowUpContentItem[]
  nextDueDate: string | null
}): string {
  return JSON.stringify([
    plan.status,
    plan.statusReason,
    plan.owner,
    plan.channel,
    plan.cadenceDays,
    [...plan.contentItems].sort(),
    plan.nextDueDate,
  ])
}

/** 状态迁移的时间戳：只补不清，避免回看时丢失历史时刻 */
function statusTimestamps(
  status: FollowUpPlanStatus,
  existing: { pausedAt: Date | null; frozenAt: Date | null; endedAt: Date | null },
  now: Date,
): { pausedAt: Date | null; frozenAt: Date | null; endedAt: Date | null } {
  if (status === 'paused') {
    return { pausedAt: existing.pausedAt ?? now, frozenAt: null, endedAt: null }
  }
  if (status === 'frozen') {
    return { pausedAt: null, frozenAt: existing.frozenAt ?? now, endedAt: null }
  }
  if (status === 'ended') {
    return { pausedAt: null, frozenAt: null, endedAt: existing.endedAt ?? now }
  }
  return { pausedAt: null, frozenAt: null, endedAt: null }
}

function toPlanRow(row: typeof followUpPlans.$inferSelect): FollowUpPlanRow {
  return {
    id: row.id,
    userId: row.userId,
    planKey: row.planKey,
    status: row.status,
    statusReason: row.statusReason,
    owner: row.owner,
    channel: row.channel,
    cadenceDays: row.cadenceDays,
    contentItems: row.contentItems,
    riskTier: row.riskTier,
    nextDueDate: row.nextDueDate,
    revision: row.revision,
    startedAt: row.startedAt,
    pausedAt: row.pausedAt,
    frozenAt: row.frozenAt,
    endedAt: row.endedAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * 幂等写入随访计划（FR-CHR-01：用户确认后写入档案，可按项修改与暂停）。
 *
 * 同一 (user, planKey) 只保留一行；内容一致时返回 unchanged 且不升 revision。
 */
export async function upsertFollowUpPlan(
  db: Db,
  userId: string,
  input: FollowUpPlanInput,
): Promise<{ plan: FollowUpPlanRow; action: FollowUpPlanAction }> {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new Error('userId 不能为空')
  }
  assertPlanInput(input)
  const next = {
    status: input.status ?? 'active',
    statusReason: input.statusReason ?? null,
    owner: input.owner,
    channel: input.channel,
    cadenceDays: input.cadenceDays,
    contentItems: [...input.contentItems],
    nextDueDate: input.nextDueDate ?? null,
  }

  return db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(followUpPlans)
      .where(and(eq(followUpPlans.userId, userId), eq(followUpPlans.planKey, input.planKey)))
      .limit(1)

    if (existing.length === 0) {
      const now = new Date()
      const stamps = statusTimestamps(next.status, { pausedAt: null, frozenAt: null, endedAt: null }, now)
      const inserted = await tx
        .insert(followUpPlans)
        .values({
          userId,
          planKey: input.planKey,
          ...next,
          ...stamps,
          revision: 1,
          startedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
      return { plan: toPlanRow(inserted[0]!), action: 'inserted' as const }
    }

    const current = existing[0]!
    const currentSignature = planSignature({
      status: current.status,
      statusReason: current.statusReason,
      owner: current.owner,
      channel: current.channel,
      cadenceDays: current.cadenceDays,
      contentItems: current.contentItems,
      nextDueDate: current.nextDueDate,
    })
    const nextSignature = planSignature(next)
    if (currentSignature === nextSignature) {
      return { plan: toPlanRow(current), action: 'unchanged' as const }
    }

    const now = new Date()
    const stamps = statusTimestamps(next.status, current, now)
    const updated = await tx
      .update(followUpPlans)
      .set({
        ...next,
        ...stamps,
        revision: current.revision + 1,
        updatedAt: now,
      })
      .where(and(eq(followUpPlans.userId, userId), eq(followUpPlans.planKey, input.planKey)))
      .returning()
    return { plan: toPlanRow(updated[0]!), action: 'updated' as const }
  })
}

/** 只改计划状态（暂停/冻结/结束/恢复），内容不变；同一状态重复调用不升 revision */
export async function setFollowUpPlanStatus(
  db: Db,
  input: { userId: string; planKey: string; status: FollowUpPlanStatus; reason?: string | null },
): Promise<{ plan: FollowUpPlanRow; action: FollowUpPlanAction }> {
  assertPlanKey(input.planKey)
  if (!(FOLLOW_UP_PLAN_STATUSES as readonly string[]).includes(input.status)) {
    throw new Error(`未知的计划状态：${input.status}`)
  }
  const reason = input.reason ?? null

  return db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(followUpPlans)
      .where(and(eq(followUpPlans.userId, input.userId), eq(followUpPlans.planKey, input.planKey)))
      .limit(1)
    if (existing.length === 0) {
      throw new Error(`随访计划不存在：${input.userId}/${input.planKey}`)
    }
    const current = existing[0]!
    if (current.status === input.status && current.statusReason === reason) {
      return { plan: toPlanRow(current), action: 'unchanged' as const }
    }

    const now = new Date()
    const stamps = statusTimestamps(input.status, current, now)
    const updated = await tx
      .update(followUpPlans)
      .set({
        status: input.status,
        statusReason: reason,
        ...stamps,
        revision: current.revision + 1,
        updatedAt: now,
      })
      .where(and(eq(followUpPlans.userId, input.userId), eq(followUpPlans.planKey, input.planKey)))
      .returning()
    return { plan: toPlanRow(updated[0]!), action: 'updated' as const }
  })
}

export async function listFollowUpPlans(db: Db, userId: string): Promise<FollowUpPlanRow[]> {
  const rows = await db
    .select()
    .from(followUpPlans)
    .where(eq(followUpPlans.userId, userId))
    .orderBy(asc(followUpPlans.id))
  return rows.map(toPlanRow)
}

export interface FollowUpRecordInput {
  userId: string
  planId: number
  dueDate: string
  status: FollowUpRecordStatus
  /** 结构化回访：问题不超过 5 个（FR-CHR-03） */
  answers: FollowUpAnswer[]
  summary?: FollowUpSummary | null
  needsManualReview?: boolean
  escalated?: boolean
  dataWindow?: Record<string, unknown> | null
  completedAt?: Date | null
}

function assertRecordInput(input: FollowUpRecordInput): void {
  if (!Number.isInteger(input.planId) || input.planId <= 0) {
    throw new Error(`planId 非法：${input.planId}`)
  }
  assertDate(input.dueDate, 'dueDate')
  if (!(FOLLOW_UP_RECORD_STATUSES as readonly string[]).includes(input.status)) {
    throw new Error(`未知的随访状态：${input.status}`)
  }
  if (input.answers.length > 5) {
    throw new Error(`随访问题不能超过 5 个，当前 ${input.answers.length} 个`)
  }
  for (const a of input.answers) {
    if (typeof a.question !== 'string' || a.question.trim() === '') {
      throw new Error('随访问题不能为空')
    }
    if (a.answer !== null && typeof a.answer !== 'string') {
      throw new Error('随访回答必须是字符串或 null')
    }
  }
}

/**
 * 幂等写入随访执行记录/小结：同一 (planId, dueDate) 只保留一行。
 *
 * 重复调用（重复导入/重复点击）不新增行；status=completed 时补完成时刻。
 */
export async function saveFollowUpRecord(
  db: Db,
  input: FollowUpRecordInput,
): Promise<{ record: FollowUpRecordRow; created: boolean }> {
  assertRecordInput(input)

  return db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(followUpRecords)
      .where(and(eq(followUpRecords.planId, input.planId), eq(followUpRecords.dueDate, input.dueDate)))
      .limit(1)

    const completedAt =
      input.status === 'completed' ? (input.completedAt ?? existing[0]?.completedAt ?? new Date()) : null

    if (existing.length === 0) {
      const inserted = await tx
        .insert(followUpRecords)
        .values({
          userId: input.userId,
          planId: input.planId,
          dueDate: input.dueDate,
          status: input.status,
          answers: input.answers,
          summary: input.summary ?? null,
          needsManualReview: input.needsManualReview ?? false,
          escalated: input.escalated ?? false,
          dataWindow: input.dataWindow ?? null,
          completedAt,
        })
        .returning()
      return { record: toRecordRow(inserted[0]!), created: true }
    }

    const updated = await tx
      .update(followUpRecords)
      .set({
        status: input.status,
        answers: input.answers,
        summary: input.summary ?? null,
        needsManualReview: input.needsManualReview ?? false,
        escalated: input.escalated ?? false,
        dataWindow: input.dataWindow ?? null,
        completedAt,
        updatedAt: new Date(),
      })
      .where(and(eq(followUpRecords.planId, input.planId), eq(followUpRecords.dueDate, input.dueDate)))
      .returning()
    return { record: toRecordRow(updated[0]!), created: false }
  })
}

function toRecordRow(row: typeof followUpRecords.$inferSelect): FollowUpRecordRow {
  return {
    id: row.id,
    userId: row.userId,
    planId: row.planId,
    dueDate: row.dueDate,
    status: row.status,
    answers: row.answers,
    summary: row.summary,
    needsManualReview: row.needsManualReview,
    escalated: row.escalated,
    dataWindow: row.dataWindow,
    completedAt: row.completedAt,
    updatedAt: row.updatedAt,
  }
}

export async function listFollowUpRecords(db: Db, userId: string): Promise<FollowUpRecordRow[]> {
  const rows = await db
    .select()
    .from(followUpRecords)
    .where(eq(followUpRecords.userId, userId))
    .orderBy(asc(followUpRecords.dueDate), asc(followUpRecords.id))
  return rows.map(toRecordRow)
}
