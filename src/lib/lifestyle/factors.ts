/**
 * DATA-03：生活方式因素选择（FR-LIFE-01、FR-LIFE-07~11 的信号留痕）。
 *
 * 本层只存 BE-07 给出的「是否有信号 / 是否有可执行动作 / 排序位次 / 选择理由」，
 * 不自行计算「证据强度 × 可控度 ÷ 执行成本」，也不把未评估写成 false / 0。
 * - 幂等键 `(user_id, factor)`：重复导入同内容不新增行、不改 updated_at；
 * - 同一批最多 1 个主攻因素；写入主攻时同用户其他主攻自动降为 not_selected；
 * - 用户明确拒绝的因素写 role=excluded，保留留痕，不删除行。
 */

import { and, asc, eq, ne } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  LIFESTYLE_FACTOR_ROLES,
  LIFESTYLE_FACTOR_SIGNALS,
  LIFESTYLE_FACTOR_SOURCES,
  lifestyleFactors,
  type LifestyleFactorCode,
  type LifestyleFactorRole,
  type LifestyleFactorSignal,
  type LifestyleFactorSource,
} from '@/lib/db/schema'
import {
  assertDate,
  assertEnum,
  assertFactor,
  assertNullableString,
  assertPositiveIntOrNull,
  assertUserId,
} from '@/lib/lifestyle/shared'

export interface LifestyleFactorInput {
  factor: LifestyleFactorCode
  role: LifestyleFactorRole
  /** 有信号 / 无信号 / 数据不足 / 单晚待观察 / 设备不支持；未评估为 null */
  signal?: LifestyleFactorSignal | null
  /** 参与判定的有效晚数；无数据为 null，不写 0 */
  evidenceNights?: number | null
  /** 是否存在可执行动作；未评估为 null */
  actionable?: boolean | null
  /** 排序位次（1 起）；未排序为 null */
  rank?: number | null
  selectionReason?: string | null
  source?: LifestyleFactorSource | null
  doctorPriority?: boolean
  /** 用户拒绝后本季度不再主动提起；不设截止为 null */
  excludedUntil?: string | null
  excludedReason?: string | null
}

export interface LifestyleFactorRow {
  factor: LifestyleFactorCode
  role: LifestyleFactorRole
  signal: LifestyleFactorSignal | null
  evidenceNights: number | null
  actionable: boolean | null
  rank: number | null
  selectionReason: string | null
  source: LifestyleFactorSource | null
  doctorPriority: boolean
  excludedUntil: string | null
  excludedReason: string | null
  updatedAt: Date
}

export interface LifestyleFactorSaveResult {
  userId: string
  total: number
  inserted: number
  updated: number
  unchanged: number
  counts: Record<LifestyleFactorRole, number>
}

function assertFactorInput(input: LifestyleFactorInput): void {
  assertFactor(input.factor)
  assertEnum(input.role, LIFESTYLE_FACTOR_ROLES, '因素角色')
  if (input.signal !== undefined && input.signal !== null) {
    assertEnum(input.signal, LIFESTYLE_FACTOR_SIGNALS, '信号判定')
  }
  if (input.source !== undefined && input.source !== null) {
    assertEnum(input.source, LIFESTYLE_FACTOR_SOURCES, '信号来源')
  }
  assertPositiveIntOrNull(input.evidenceNights, 'evidenceNights')
  assertPositiveIntOrNull(input.rank, 'rank')
  assertNullableString(input.selectionReason, 'selectionReason')
  assertNullableString(input.excludedReason, 'excludedReason')
  if (input.excludedUntil !== undefined && input.excludedUntil !== null) {
    assertDate(input.excludedUntil, 'excludedUntil')
  }
  if (input.actionable !== undefined && input.actionable !== null && typeof input.actionable !== 'boolean') {
    throw new Error('actionable 必须是布尔值或 null')
  }
}

/** 同一批内同因素后者覆盖前者；显式拒绝「一次两个主攻」与「超过 2 个观察项」 */
export function normalizeLifestyleFactorInputs(items: LifestyleFactorInput[]): LifestyleFactorInput[] {
  const byFactor = new Map<LifestyleFactorCode, LifestyleFactorInput>()
  for (const item of items) {
    assertFactorInput(item)
    byFactor.set(item.factor, {
      factor: item.factor,
      role: item.role,
      signal: item.signal ?? null,
      evidenceNights: item.evidenceNights ?? null,
      actionable: item.actionable ?? null,
      rank: item.rank ?? null,
      selectionReason: item.selectionReason ?? null,
      source: item.source ?? null,
      doctorPriority: item.doctorPriority ?? false,
      excludedUntil: item.excludedUntil ?? null,
      excludedReason: item.excludedReason ?? null,
    })
  }
  const normalized = [...byFactor.values()]
  const primary = normalized.filter((i) => i.role === 'primary')
  if (primary.length > 1) {
    throw new Error(`主攻因素最多 1 个，当前 ${primary.length} 个`)
  }
  const observation = normalized.filter((i) => i.role === 'observation')
  if (observation.length > 2) {
    throw new Error(`观察项最多 2 个，当前 ${observation.length} 个`)
  }
  return normalized
}

function factorSignature(row: {
  role: LifestyleFactorRole
  signal: LifestyleFactorSignal | null
  evidenceNights: number | null
  actionable: boolean | null
  rank: number | null
  selectionReason: string | null
  source: LifestyleFactorSource | null
  doctorPriority: boolean
  excludedUntil: string | null
  excludedReason: string | null
}): string {
  return JSON.stringify([
    row.role,
    row.signal,
    row.evidenceNights,
    row.actionable,
    row.rank,
    row.selectionReason,
    row.source,
    row.doctorPriority,
    row.excludedUntil,
    row.excludedReason,
  ])
}

function toFactorRow(row: typeof lifestyleFactors.$inferSelect): LifestyleFactorRow {
  return {
    factor: row.factor,
    role: row.role,
    signal: row.signal,
    evidenceNights: row.evidenceNights,
    actionable: row.actionable,
    rank: row.rank,
    selectionReason: row.selectionReason,
    source: row.source,
    doctorPriority: row.doctorPriority,
    excludedUntil: row.excludedUntil,
    excludedReason: row.excludedReason,
    updatedAt: row.updatedAt,
  }
}

/**
 * 幂等写入因素选择（FR-LIFE-01 第 1–4 步）。
 *
 * 重复写入同内容返回 unchanged；写入主攻时同用户其他主攻降为 not_selected，
 * 保证「一次只主攻一个因素」的库内不变量。
 */
export async function saveLifestyleFactors(
  db: Db,
  userId: string,
  items: LifestyleFactorInput[],
): Promise<LifestyleFactorSaveResult> {
  assertUserId(userId)
  const normalized = normalizeLifestyleFactorInputs(items)
  let inserted = 0
  let updated = 0
  let unchanged = 0

  await db.transaction(async (tx) => {
    const primary = normalized.find((item) => item.role === 'primary')
    if (primary) {
      await tx
        .update(lifestyleFactors)
        .set({ role: 'not_selected', updatedAt: new Date() })
        .where(
          and(
            eq(lifestyleFactors.userId, userId),
            eq(lifestyleFactors.role, 'primary'),
            ne(lifestyleFactors.factor, primary.factor),
          ),
        )
    }

    for (const item of normalized) {
      const now = new Date()
      const values = {
        userId,
        factor: item.factor,
        role: item.role,
        signal: item.signal ?? null,
        evidenceNights: item.evidenceNights ?? null,
        actionable: item.actionable ?? null,
        rank: item.rank ?? null,
        selectionReason: item.selectionReason ?? null,
        source: item.source ?? null,
        doctorPriority: item.doctorPriority ?? false,
        excludedUntil: item.excludedUntil ?? null,
        excludedReason: item.excludedReason ?? null,
      }

      // 先插入：并发同键由唯一索引兜底（onConflictDoNothing），不抛 23505
      const insertOnce = async () =>
        tx.insert(lifestyleFactors).values(values).onConflictDoNothing().returning()
      const insertedRows = await insertOnce()
      if (insertedRows.length > 0) {
        inserted += 1
        continue
      }

      let existing = await tx
        .select()
        .from(lifestyleFactors)
        .where(and(eq(lifestyleFactors.userId, userId), eq(lifestyleFactors.factor, item.factor)))
        .limit(1)
      if (existing.length === 0) {
        const retried = await insertOnce()
        if (retried.length > 0) {
          inserted += 1
          continue
        }
        existing = await tx
          .select()
          .from(lifestyleFactors)
          .where(and(eq(lifestyleFactors.userId, userId), eq(lifestyleFactors.factor, item.factor)))
          .limit(1)
        if (existing.length === 0) {
          throw new Error(`因素并发写入未收敛：${userId}/${item.factor}`)
        }
      }

      const current = existing[0]!
      if (factorSignature(current) === factorSignature(values)) {
        unchanged += 1
        continue
      }

      await tx
        .update(lifestyleFactors)
        .set({ ...values, updatedAt: now })
        .where(and(eq(lifestyleFactors.userId, userId), eq(lifestyleFactors.factor, item.factor)))
      updated += 1
    }
  })

  const all = await listLifestyleFactors(db, userId)
  const counts: Record<LifestyleFactorRole, number> = {
    primary: 0,
    observation: 0,
    not_selected: 0,
    excluded: 0,
  }
  for (const row of all) counts[row.role] += 1

  return {
    userId,
    total: normalized.length,
    inserted,
    updated,
    unchanged,
    counts,
  }
}

export async function listLifestyleFactors(db: Db, userId: string): Promise<LifestyleFactorRow[]> {
  const rows = await db
    .select()
    .from(lifestyleFactors)
    .where(eq(lifestyleFactors.userId, userId))
    .orderBy(asc(lifestyleFactors.factor))
  return rows.map(toFactorRow)
}

export async function listLifestyleFactorsByRole(
  db: Db,
  userId: string,
  role: LifestyleFactorRole,
): Promise<LifestyleFactorRow[]> {
  const rows = await db
    .select()
    .from(lifestyleFactors)
    .where(and(eq(lifestyleFactors.userId, userId), eq(lifestyleFactors.role, role)))
    .orderBy(asc(lifestyleFactors.factor))
  return rows.map(toFactorRow)
}
