/**
 * DATA-03 增补：体重序列（FR-LIFE-09「BMI/体重趋势连续 4 周上升」）。
 *
 * 只做行为层体重记录，不存热量、代餐、药物与减重处方，也不判断「是否超重」：
 * - 幂等键 `(user_id, measured_date, source)`：同日同来源只保留一行；
 * - 同值重复录入返回 unchanged；数值更正更新同一行并保留首次 created_at；
 * - `weightKg` 缺失写 null，不写 0；有值时必须 > 0。
 */

import { and, asc, eq, gte, lte } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  LIFESTYLE_WEIGHT_SOURCES,
  lifestyleWeightRecords,
  type LifestyleWeightSource,
} from '@/lib/db/schema'
import { assertDate, assertEnum, assertUserId } from '@/lib/lifestyle/shared'

export interface WeightRecordInput {
  userId: string
  /** 测量日 YYYY-MM-DD */
  measuredDate: string
  /** 体重 kg；缺失为 null，不写 0 */
  weightKg: number | null
  source: LifestyleWeightSource
}

export interface WeightRecordRow {
  id: number
  userId: string
  measuredDate: string
  weightKg: number | null
  source: LifestyleWeightSource
  createdAt: Date
}

export type WeightRecordAction = 'inserted' | 'updated' | 'unchanged'

function assertWeightInput(input: WeightRecordInput): void {
  assertUserId(input.userId)
  assertDate(input.measuredDate, 'measuredDate')
  assertEnum(input.source, LIFESTYLE_WEIGHT_SOURCES, '体重来源')
  if (input.weightKg === null) return
  if (typeof input.weightKg !== 'number' || !Number.isFinite(input.weightKg) || input.weightKg <= 0) {
    throw new Error(`weightKg 必须是正数或 null（缺失不写 0）：${input.weightKg}`)
  }
}

function toWeightRow(row: typeof lifestyleWeightRecords.$inferSelect): WeightRecordRow {
  return {
    id: row.id,
    userId: row.userId,
    measuredDate: row.measuredDate,
    weightKg: row.weightKg,
    source: row.source,
    createdAt: row.createdAt,
  }
}

/**
 * 幂等写入体重记录：同日同来源只保留一行。
 *
 * 先 onConflictDoNothing 插入；冲突后回读，同值返回 unchanged，
 * 数值更正更新同一行并保留首次 created_at。
 */
export async function recordWeight(
  db: Db,
  input: WeightRecordInput,
): Promise<{ record: WeightRecordRow; action: WeightRecordAction }> {
  assertWeightInput(input)

  return db.transaction(async (tx) => {
    const values = {
      userId: input.userId,
      measuredDate: input.measuredDate,
      weightKg: input.weightKg,
      source: input.source,
    }

    // 先插入：并发同键由唯一索引兜底，不抛 23505
    const insertOnce = async () =>
      tx.insert(lifestyleWeightRecords).values(values).onConflictDoNothing().returning()
    const inserted = await insertOnce()
    if (inserted.length > 0) {
      return { record: toWeightRow(inserted[0]!), action: 'inserted' as const }
    }

    let existing = await tx
      .select()
      .from(lifestyleWeightRecords)
      .where(
        and(
          eq(lifestyleWeightRecords.userId, input.userId),
          eq(lifestyleWeightRecords.measuredDate, input.measuredDate),
          eq(lifestyleWeightRecords.source, input.source),
        ),
      )
      .limit(1)
    if (existing.length === 0) {
      const retried = await insertOnce()
      if (retried.length > 0) {
        return { record: toWeightRow(retried[0]!), action: 'inserted' as const }
      }
      existing = await tx
        .select()
        .from(lifestyleWeightRecords)
        .where(
          and(
            eq(lifestyleWeightRecords.userId, input.userId),
            eq(lifestyleWeightRecords.measuredDate, input.measuredDate),
            eq(lifestyleWeightRecords.source, input.source),
          ),
        )
        .limit(1)
      if (existing.length === 0) {
        throw new Error(
          `体重记录并发写入未收敛：${input.userId}/${input.measuredDate}/${input.source}`,
        )
      }
    }

    const current = existing[0]!
    if (current.weightKg === input.weightKg) {
      return { record: toWeightRow(current), action: 'unchanged' as const }
    }

    const updated = await tx
      .update(lifestyleWeightRecords)
      .set({ weightKg: input.weightKg })
      .where(eq(lifestyleWeightRecords.id, current.id))
      .returning()
    return { record: toWeightRow(updated[0]!), action: 'updated' as const }
  })
}

/** 按测量日升序返回体重序列，可按日期区间截取；不补 0、不前向填充 */
export async function listWeightSeries(
  db: Db,
  input: { userId: string; from?: string; to?: string },
): Promise<WeightRecordRow[]> {
  assertUserId(input.userId)
  if (input.from !== undefined) assertDate(input.from, 'from')
  if (input.to !== undefined) assertDate(input.to, 'to')
  if (input.from !== undefined && input.to !== undefined && input.from > input.to) {
    throw new Error(`from 不能晚于 to：${input.from} > ${input.to}`)
  }

  const rows = await db
    .select()
    .from(lifestyleWeightRecords)
    .where(
      and(
        eq(lifestyleWeightRecords.userId, input.userId),
        input.from !== undefined ? gte(lifestyleWeightRecords.measuredDate, input.from) : undefined,
        input.to !== undefined ? lte(lifestyleWeightRecords.measuredDate, input.to) : undefined,
      ),
    )
    .orderBy(asc(lifestyleWeightRecords.measuredDate), asc(lifestyleWeightRecords.id))
  return rows.map(toWeightRow)
}
