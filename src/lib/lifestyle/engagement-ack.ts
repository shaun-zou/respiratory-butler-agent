/**
 * BE-07：断签 / 暂停恢复询问的确认留痕（FR-LIFE-06；0013）。
 *
 * 低压询问「只做一次」不能靠 FE 本地状态，必须服务端留痕：
 * - 幂等键 `(user_id, plan_id, plan_revision, kind)`，并发同键由唯一索引兜底，重复确认返回 unchanged；
 * - `ackKey = planId|revision|kind` 是界面回传的确认标识，与唯一键同源；
 * - revision 变化（改版 / 恢复）后旧确认不匹配新版本，询问重新按规则判断；
 * - 暂停恢复确认在计划回到 active 时清除，让下一次暂停可以再次询问。
 *
 * 只记录「用户已处理该询问」，不存自由文本、不做情绪或完成率评分。
 */

import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  lifestyleEngagementAcks,
  type LifestyleAckKind,
} from '@/lib/db/schema'

export interface EngagementAckRow {
  id: number
  userId: string
  planId: number
  planRevision: number
  kind: LifestyleAckKind
  ackKey: string
  createdAt: Date
}

export type EngagementAckAction = 'inserted' | 'unchanged'

/** 询问确认标识：与唯一键同源，不含用户自由文本 */
export function engagementAckKey(
  planId: number,
  planRevision: number,
  kind: LifestyleAckKind,
): string {
  return `${planId}|${planRevision}|${kind}`
}

function toAckRow(row: typeof lifestyleEngagementAcks.$inferSelect): EngagementAckRow {
  return {
    id: row.id,
    userId: row.userId,
    planId: row.planId,
    planRevision: row.planRevision,
    kind: row.kind,
    ackKey: row.ackKey,
    createdAt: row.createdAt,
  }
}

export async function listEngagementAcks(
  db: Db,
  input: { userId: string; planId: number },
): Promise<EngagementAckRow[]> {
  const rows = await db
    .select()
    .from(lifestyleEngagementAcks)
    .where(
      and(
        eq(lifestyleEngagementAcks.userId, input.userId),
        eq(lifestyleEngagementAcks.planId, input.planId),
      ),
    )
    .orderBy(asc(lifestyleEngagementAcks.id))
  return rows.map(toAckRow)
}

export async function hasEngagementAck(
  db: Db,
  input: { userId: string; planId: number; planRevision: number; kind: LifestyleAckKind },
): Promise<boolean> {
  const rows = await db
    .select({ id: lifestyleEngagementAcks.id })
    .from(lifestyleEngagementAcks)
    .where(
      and(
        eq(lifestyleEngagementAcks.userId, input.userId),
        eq(lifestyleEngagementAcks.planId, input.planId),
        eq(lifestyleEngagementAcks.planRevision, input.planRevision),
        eq(lifestyleEngagementAcks.kind, input.kind),
      ),
    )
    .limit(1)
  return rows.length > 0
}

/**
 * 幂等写入确认：先 onConflictDoNothing 插入，冲突后回读返回 unchanged。
 * 同用户同计划同版本同询问并发只落 1 行，不抛 23505。
 */
export async function recordEngagementAck(
  db: Db,
  input: { userId: string; planId: number; planRevision: number; kind: LifestyleAckKind },
): Promise<{ ack: EngagementAckRow; action: EngagementAckAction }> {
  const ackKey = engagementAckKey(input.planId, input.planRevision, input.kind)

  return db.transaction(async (tx) => {
    const insertOnce = async () =>
      tx
        .insert(lifestyleEngagementAcks)
        .values({
          userId: input.userId,
          planId: input.planId,
          planRevision: input.planRevision,
          kind: input.kind,
          ackKey,
        })
        .onConflictDoNothing()
        .returning()
    const inserted = await insertOnce()
    if (inserted.length > 0) {
      return { ack: toAckRow(inserted[0]!), action: 'inserted' as const }
    }

    const existingQuery = () =>
      tx
        .select()
        .from(lifestyleEngagementAcks)
        .where(
          and(
            eq(lifestyleEngagementAcks.userId, input.userId),
            eq(lifestyleEngagementAcks.planId, input.planId),
            eq(lifestyleEngagementAcks.planRevision, input.planRevision),
            eq(lifestyleEngagementAcks.kind, input.kind),
          ),
        )
        .limit(1)
    let existing = await existingQuery()
    if (existing.length === 0) {
      const retried = await insertOnce()
      if (retried.length > 0) {
        return { ack: toAckRow(retried[0]!), action: 'inserted' as const }
      }
      existing = await existingQuery()
      if (existing.length === 0) {
        throw new Error(
          `询问确认并发写入未收敛：${input.userId}/${input.planId}/${input.planRevision}/${input.kind}`,
        )
      }
    }
    return { ack: toAckRow(existing[0]!), action: 'unchanged' as const }
  })
}

/** 恢复 active 时重置暂停恢复确认：下一次暂停到期末可以再次询问 */
export async function clearPauseResumeAcks(
  db: Db,
  input: { userId: string; planId: number },
): Promise<number> {
  const deleted = await db
    .delete(lifestyleEngagementAcks)
    .where(
      and(
        eq(lifestyleEngagementAcks.userId, input.userId),
        eq(lifestyleEngagementAcks.planId, input.planId),
        eq(lifestyleEngagementAcks.kind, 'pause_resume'),
      ),
    )
    .returning({ id: lifestyleEngagementAcks.id })
  return deleted.length
}
