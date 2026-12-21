/**
 * DATA-03：微任务打卡（FR-LIFE-04/05/06）。
 *
 * 打卡只有三态：是 / 没做到 / 换了个做法；不做逐项打分，不做负向激励。
 * - 幂等键 `(task_id, checkin_date)`：同一任务同一天只保留一行；
 * - 重复提交同状态不改 updated_at，改状态视为用户更正并保留首次 created_at；
 * - `feedback` 由 BE-07 基于数据生成（≤2 句），本层只存，不生成文案；
 * - 无设备数据时 evidence_status=no_device_data，反馈只写「已记录」由 BE-07 负责。
 */

import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  LIFESTYLE_CHECKIN_EVIDENCE,
  LIFESTYLE_CHECKIN_STATUSES,
  lifestyleCheckins,
  lifestyleTasks,
  type LifestyleCheckinEvidence,
  type LifestyleCheckinStatus,
} from '@/lib/db/schema'
import {
  assertDate,
  assertEnum,
  assertNullableString,
  assertUserId,
} from '@/lib/lifestyle/shared'

export interface LifestyleCheckinInput {
  userId: string
  taskId: number
  /** 本地日 YYYY-MM-DD */
  checkinDate: string
  status: LifestyleCheckinStatus
  /** 「换了个做法」的说明；未填为 null */
  note?: string | null
  /** 与设备数据一致性；未比对为 null */
  evidenceStatus?: LifestyleCheckinEvidence | null
  /** 基于数据的一句反馈（≤2 句）；BE-07 生成 */
  feedback?: string | null
}

export interface LifestyleCheckinRow {
  id: number
  userId: string
  planId: number
  taskId: number
  checkinDate: string
  status: LifestyleCheckinStatus
  note: string | null
  evidenceStatus: LifestyleCheckinEvidence | null
  feedback: string | null
  createdAt: Date
  updatedAt: Date
}

export type LifestyleCheckinAction = 'inserted' | 'updated' | 'unchanged'

function assertCheckinInput(input: LifestyleCheckinInput): void {
  assertUserId(input.userId)
  if (!Number.isInteger(input.taskId) || input.taskId <= 0) {
    throw new Error(`taskId 非法：${input.taskId}`)
  }
  assertDate(input.checkinDate, 'checkinDate')
  assertEnum(input.status, LIFESTYLE_CHECKIN_STATUSES, '打卡状态')
  if (input.evidenceStatus !== undefined && input.evidenceStatus !== null) {
    assertEnum(input.evidenceStatus, LIFESTYLE_CHECKIN_EVIDENCE, '打卡证据状态')
  }
  assertNullableString(input.note, 'note')
  assertNullableString(input.feedback, 'feedback')
}

function toCheckinRow(row: typeof lifestyleCheckins.$inferSelect): LifestyleCheckinRow {
  return {
    id: row.id,
    userId: row.userId,
    planId: row.planId,
    taskId: row.taskId,
    checkinDate: row.checkinDate,
    status: row.status,
    note: row.note,
    evidenceStatus: row.evidenceStatus,
    feedback: row.feedback,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * 幂等打卡：同一任务同一天只落一行。
 *
 * 先 onConflictDoNothing 插入；冲突后回读，内容一致返回 unchanged，
 * 状态/说明/证据/反馈有变化时更新并保留首次 created_at（用户可更正当天打卡）。
 */
export async function recordLifestyleCheckin(
  db: Db,
  input: LifestyleCheckinInput,
): Promise<{ checkin: LifestyleCheckinRow; action: LifestyleCheckinAction }> {
  assertCheckinInput(input)

  return db.transaction(async (tx) => {
    const tasks = await tx
      .select()
      .from(lifestyleTasks)
      .where(eq(lifestyleTasks.id, input.taskId))
      .limit(1)
    if (tasks.length === 0) {
      throw new Error(`微任务不存在：${input.taskId}`)
    }
    const task = tasks[0]!
    if (task.userId !== input.userId) {
      throw new Error(`微任务不属于该用户：${input.taskId}`)
    }

    const values = {
      userId: input.userId,
      planId: task.planId,
      taskId: input.taskId,
      checkinDate: input.checkinDate,
      status: input.status,
      note: input.note ?? null,
      evidenceStatus: input.evidenceStatus ?? null,
      feedback: input.feedback ?? null,
    }

    // 先插入：并发同键由唯一索引兜底，不抛 23505
    const insertOnce = async () =>
      tx.insert(lifestyleCheckins).values(values).onConflictDoNothing().returning()
    const inserted = await insertOnce()
    if (inserted.length > 0) {
      return { checkin: toCheckinRow(inserted[0]!), action: 'inserted' as const }
    }

    let existing = await tx
      .select()
      .from(lifestyleCheckins)
      .where(
        and(
          eq(lifestyleCheckins.taskId, input.taskId),
          eq(lifestyleCheckins.checkinDate, input.checkinDate),
        ),
      )
      .limit(1)
    if (existing.length === 0) {
      const retried = await insertOnce()
      if (retried.length > 0) {
        return { checkin: toCheckinRow(retried[0]!), action: 'inserted' as const }
      }
      existing = await tx
        .select()
        .from(lifestyleCheckins)
        .where(
          and(
            eq(lifestyleCheckins.taskId, input.taskId),
            eq(lifestyleCheckins.checkinDate, input.checkinDate),
          ),
        )
        .limit(1)
      if (existing.length === 0) {
        throw new Error(`打卡并发写入未收敛：${input.taskId}/${input.checkinDate}`)
      }
    }

    const current = existing[0]!
    if (
      current.status === values.status &&
      (current.note ?? null) === values.note &&
      (current.evidenceStatus ?? null) === values.evidenceStatus &&
      (current.feedback ?? null) === values.feedback
    ) {
      return { checkin: toCheckinRow(current), action: 'unchanged' as const }
    }

    const updated = await tx
      .update(lifestyleCheckins)
      .set({
        status: values.status,
        note: values.note,
        evidenceStatus: values.evidenceStatus,
        feedback: values.feedback,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(lifestyleCheckins.taskId, input.taskId),
          eq(lifestyleCheckins.checkinDate, input.checkinDate),
        ),
      )
      .returning()
    return { checkin: toCheckinRow(updated[0]!), action: 'updated' as const }
  })
}

export async function listLifestyleCheckins(db: Db, userId: string): Promise<LifestyleCheckinRow[]> {
  const rows = await db
    .select()
    .from(lifestyleCheckins)
    .where(eq(lifestyleCheckins.userId, userId))
    .orderBy(asc(lifestyleCheckins.checkinDate), asc(lifestyleCheckins.taskId))
  return rows.map(toCheckinRow)
}

export async function listLifestyleCheckinsByPlan(
  db: Db,
  planId: number,
): Promise<LifestyleCheckinRow[]> {
  const rows = await db
    .select()
    .from(lifestyleCheckins)
    .where(eq(lifestyleCheckins.planId, planId))
    .orderBy(asc(lifestyleCheckins.checkinDate), asc(lifestyleCheckins.taskId))
  return rows.map(toCheckinRow)
}

export async function listLifestyleCheckinsByTask(
  db: Db,
  taskId: number,
): Promise<LifestyleCheckinRow[]> {
  const rows = await db
    .select()
    .from(lifestyleCheckins)
    .where(eq(lifestyleCheckins.taskId, taskId))
    .orderBy(asc(lifestyleCheckins.checkinDate))
  return rows.map(toCheckinRow)
}
