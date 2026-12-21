/**
 * DATA-03：干预效果归因与阶段复盘（FR-LIFE-13/14）。
 *
 * 本层只存 BE-07 给出的三段对照（执行情况 → 中间指标 → 结果指标）、样本晚数、
 * 可比性与混杂因素，不计算指标、不补 0、不写因果定论：
 * - 幂等键 `attribution_key = userId|factor|periodStart|periodEnd`；
 * - 重复写入同内容不改 revision / updated_at，内容变更升 revision；
 * - `not_causal` 固定 true，界面必须标注「观察到变化，不构成因果结论」；
 * - `confounders=null` 表示未评估，`[]` 表示已评估且未记录到混杂因素。
 */

import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  LIFESTYLE_ATTRIBUTION_CONCLUSIONS,
  LIFESTYLE_NEXT_ACTIONS,
  lifestyleAttributions,
  type LifestyleAttributionConclusion,
  type LifestyleFactorCode,
  type LifestyleNextAction,
} from '@/lib/db/schema'
import {
  assertDateRange,
  assertEnum,
  assertFactor,
  assertNullableString,
  assertPositiveIntOrNull,
  assertUserId,
  stableStringify,
} from '@/lib/lifestyle/shared'

export interface LifestyleAttributionInput {
  userId: string
  /** 关联周计划；跨周归因可为 null */
  planId?: number | null
  factor: LifestyleFactorCode
  periodStart: string
  periodEnd: string
  /** 执行情况（打卡统计等）；未记录为 null */
  execution?: Record<string, unknown> | null
  /** 中间指标；未记录为 null */
  intermediateMetrics?: Record<string, unknown> | null
  /** 结果指标；未记录为 null */
  resultMetrics?: Record<string, unknown> | null
  /** 同类条件样本晚数；缺失为 null，不写 0 */
  sampleNights?: number | null
  /** 执行周数；缺失为 null */
  executionWeeks?: number | null
  /** 期间是否可比；未评估为 null */
  comparable?: boolean | null
  /** 混杂因素；null=未评估，[]=已评估无混杂 */
  confounders?: string[] | null
  conclusion?: LifestyleAttributionConclusion | null
  conclusionNote?: string | null
  nextAction?: LifestyleNextAction | null
  /** 阶段复盘卡结构；未生成为 null */
  review?: Record<string, unknown> | null
}

export interface LifestyleAttributionRow {
  id: number
  userId: string
  planId: number | null
  factor: LifestyleFactorCode
  periodStart: string
  periodEnd: string
  execution: Record<string, unknown> | null
  intermediateMetrics: Record<string, unknown> | null
  resultMetrics: Record<string, unknown> | null
  sampleNights: number | null
  executionWeeks: number | null
  comparable: boolean | null
  confounders: string[] | null
  conclusion: LifestyleAttributionConclusion | null
  conclusionNote: string | null
  nextAction: LifestyleNextAction | null
  review: Record<string, unknown> | null
  notCausal: boolean
  revision: number
  attributionKey: string
  updatedAt: Date
}

export type LifestyleAttributionAction = 'inserted' | 'updated' | 'unchanged'

function assertJsonObjectOrNull(
  value: Record<string, unknown> | null | undefined,
  label: string,
): void {
  if (value === undefined || value === null) return
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} 必须是对象或 null`)
  }
}

function assertAttributionInput(input: LifestyleAttributionInput): void {
  assertUserId(input.userId)
  if (input.planId !== undefined && input.planId !== null) {
    if (!Number.isInteger(input.planId) || input.planId <= 0) {
      throw new Error(`planId 非法：${input.planId}`)
    }
  }
  assertFactor(input.factor)
  assertDateRange(input.periodStart, input.periodEnd)
  assertJsonObjectOrNull(input.execution, 'execution')
  assertJsonObjectOrNull(input.intermediateMetrics, 'intermediateMetrics')
  assertJsonObjectOrNull(input.resultMetrics, 'resultMetrics')
  assertJsonObjectOrNull(input.review, 'review')
  assertPositiveIntOrNull(input.sampleNights, 'sampleNights')
  assertPositiveIntOrNull(input.executionWeeks, 'executionWeeks')
  if (input.comparable !== undefined && input.comparable !== null && typeof input.comparable !== 'boolean') {
    throw new Error('comparable 必须是布尔值或 null')
  }
  if (input.confounders !== undefined && input.confounders !== null) {
    if (!Array.isArray(input.confounders) || input.confounders.some((item) => typeof item !== 'string' || item.trim() === '')) {
      throw new Error('confounders 必须是非空字符串数组或 null')
    }
  }
  if (input.conclusion !== undefined && input.conclusion !== null) {
    assertEnum(input.conclusion, LIFESTYLE_ATTRIBUTION_CONCLUSIONS, '归因结论')
  }
  if (input.nextAction !== undefined && input.nextAction !== null) {
    assertEnum(input.nextAction, LIFESTYLE_NEXT_ACTIONS, '复盘建议')
  }
  assertNullableString(input.conclusionNote, 'conclusionNote')
}

function attributionSignature(row: {
  planId: number | null
  factor: LifestyleFactorCode
  periodStart: string
  periodEnd: string
  execution: Record<string, unknown> | null
  intermediateMetrics: Record<string, unknown> | null
  resultMetrics: Record<string, unknown> | null
  sampleNights: number | null
  executionWeeks: number | null
  comparable: boolean | null
  confounders: string[] | null
  conclusion: LifestyleAttributionConclusion | null
  conclusionNote: string | null
  nextAction: LifestyleNextAction | null
  review: Record<string, unknown> | null
}): string {
  return stableStringify([
    row.planId,
    row.factor,
    row.periodStart,
    row.periodEnd,
    row.execution,
    row.intermediateMetrics,
    row.resultMetrics,
    row.sampleNights,
    row.executionWeeks,
    row.comparable,
    row.confounders,
    row.conclusion,
    row.conclusionNote,
    row.nextAction,
    row.review,
  ])
}

function toAttributionRow(
  row: typeof lifestyleAttributions.$inferSelect,
): LifestyleAttributionRow {
  return {
    id: row.id,
    userId: row.userId,
    planId: row.planId,
    factor: row.factor,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    execution: row.execution ?? null,
    intermediateMetrics: row.intermediateMetrics ?? null,
    resultMetrics: row.resultMetrics ?? null,
    sampleNights: row.sampleNights,
    executionWeeks: row.executionWeeks,
    comparable: row.comparable,
    confounders: row.confounders ?? null,
    conclusion: row.conclusion,
    conclusionNote: row.conclusionNote,
    nextAction: row.nextAction,
    review: row.review ?? null,
    notCausal: row.notCausal,
    revision: row.revision,
    attributionKey: row.attributionKey,
    updatedAt: row.updatedAt,
  }
}

/** 归因键段内转义：先 % 再 |，避免用户标识里的分隔符破坏 key 口径 */
function escapeAttributionSegment(value: string): string {
  return value.replace(/%/g, '%25').replace(/\|/g, '%7C')
}

export function lifestyleAttributionKey(
  userId: string,
  factor: LifestyleFactorCode,
  periodStart: string,
  periodEnd: string,
): string {
  return [userId, factor, periodStart, periodEnd].map(escapeAttributionSegment).join('|')
}

/**
 * 幂等写入归因/复盘：同一因素同一周期只保留一行。
 *
 * 先 onConflictDoNothing 插入；冲突后回读，内容一致返回 unchanged，
 * 内容变化升 revision 并保留 created_at。`not_causal` 始终写 true。
 */
export async function saveLifestyleAttribution(
  db: Db,
  input: LifestyleAttributionInput,
): Promise<{ attribution: LifestyleAttributionRow; action: LifestyleAttributionAction }> {
  assertAttributionInput(input)
  const attributionKey = lifestyleAttributionKey(
    input.userId,
    input.factor,
    input.periodStart,
    input.periodEnd,
  )
  const values = {
    userId: input.userId,
    planId: input.planId ?? null,
    factor: input.factor,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    execution: input.execution ?? null,
    intermediateMetrics: input.intermediateMetrics ?? null,
    resultMetrics: input.resultMetrics ?? null,
    sampleNights: input.sampleNights ?? null,
    executionWeeks: input.executionWeeks ?? null,
    comparable: input.comparable ?? null,
    confounders: input.confounders ?? null,
    conclusion: input.conclusion ?? null,
    conclusionNote: input.conclusionNote ?? null,
    nextAction: input.nextAction ?? null,
    review: input.review ?? null,
    notCausal: true,
    attributionKey,
  }

  return db.transaction(async (tx) => {
    const now = new Date()
    // 先插入：并发同键由唯一索引兜底，不抛 23505
    const insertOnce = async () =>
      tx
        .insert(lifestyleAttributions)
        .values({ ...values, revision: 1, createdAt: now, updatedAt: now })
        .onConflictDoNothing()
        .returning()
    const inserted = await insertOnce()
    if (inserted.length > 0) {
      return { attribution: toAttributionRow(inserted[0]!), action: 'inserted' as const }
    }

    let existing = await tx
      .select()
      .from(lifestyleAttributions)
      .where(eq(lifestyleAttributions.attributionKey, attributionKey))
      .limit(1)
    if (existing.length === 0) {
      const retried = await insertOnce()
      if (retried.length > 0) {
        return { attribution: toAttributionRow(retried[0]!), action: 'inserted' as const }
      }
      existing = await tx
        .select()
        .from(lifestyleAttributions)
        .where(eq(lifestyleAttributions.attributionKey, attributionKey))
        .limit(1)
      if (existing.length === 0) {
        throw new Error(`归因并发写入未收敛：${attributionKey}`)
      }
    }

    const current = existing[0]!
    if (
      attributionSignature({
        planId: current.planId,
        factor: current.factor,
        periodStart: current.periodStart,
        periodEnd: current.periodEnd,
        execution: current.execution ?? null,
        intermediateMetrics: current.intermediateMetrics ?? null,
        resultMetrics: current.resultMetrics ?? null,
        sampleNights: current.sampleNights,
        executionWeeks: current.executionWeeks,
        comparable: current.comparable,
        confounders: current.confounders ?? null,
        conclusion: current.conclusion,
        conclusionNote: current.conclusionNote,
        nextAction: current.nextAction,
        review: current.review ?? null,
      }) === attributionSignature(values)
    ) {
      return { attribution: toAttributionRow(current), action: 'unchanged' as const }
    }

    const updated = await tx
      .update(lifestyleAttributions)
      .set({ ...values, revision: current.revision + 1, updatedAt: now })
      .where(eq(lifestyleAttributions.attributionKey, attributionKey))
      .returning()
    return { attribution: toAttributionRow(updated[0]!), action: 'updated' as const }
  })
}

export async function listLifestyleAttributions(
  db: Db,
  userId: string,
): Promise<LifestyleAttributionRow[]> {
  const rows = await db
    .select()
    .from(lifestyleAttributions)
    .where(eq(lifestyleAttributions.userId, userId))
    .orderBy(asc(lifestyleAttributions.periodStart), asc(lifestyleAttributions.id))
  return rows.map(toAttributionRow)
}

export async function listLifestyleAttributionsByFactor(
  db: Db,
  userId: string,
  factor: LifestyleFactorCode,
): Promise<LifestyleAttributionRow[]> {
  const rows = await db
    .select()
    .from(lifestyleAttributions)
    .where(
      and(eq(lifestyleAttributions.userId, userId), eq(lifestyleAttributions.factor, factor)),
    )
    .orderBy(asc(lifestyleAttributions.periodStart), asc(lifestyleAttributions.id))
  return rows.map(toAttributionRow)
}
