/**
 * DATA-01 首批：慢病合并症标签（FR-CHR-01）。
 *
 * 只做「候选 → 确认/否认」的状态收敛与读取，不做诊断、不做风险分层：
 * - 候选标签不参与风险分层（FD-54），确认后才可用于随访计划；
 * - 重复导入按 (user_id, tag) 唯一键收敛，不产生重复行，内容一致时不改 updated_at；
 * - 表内不含姓名/手机号/证件号/地址，来源备注只写「自述/回填/授权第三方」。
 */

import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  CHRONIC_TAG_CODES,
  CHRONIC_TAG_SOURCES,
  CHRONIC_TAG_STATUSES,
  chronicTags,
  type ChronicTagCode,
  type ChronicTagSource,
  type ChronicTagStatus,
} from '@/lib/db/schema'

export interface ChronicTagInput {
  tag: ChronicTagCode
  status: ChronicTagStatus
  source: ChronicTagSource
  /** 来源备注（不含身份信息） */
  sourceNote?: string | null
}

export interface ChronicTagImportResult {
  userId: string
  /** 本次导入涉及的标签数 */
  total: number
  inserted: number
  updated: number
  unchanged: number
  /** 导入后该用户的标签状态分布 */
  counts: Record<ChronicTagStatus, number>
}

export interface ChronicTagRow {
  tag: ChronicTagCode
  status: ChronicTagStatus
  source: ChronicTagSource
  sourceNote: string | null
  notDiagnosis: boolean
  candidateAt: Date
  decidedAt: Date | null
  updatedAt: Date
}

function assertTag(value: string): asserts value is ChronicTagCode {
  if (!(CHRONIC_TAG_CODES as readonly string[]).includes(value)) {
    throw new Error(`未知的慢病标签：${value}`)
  }
}

function assertStatus(value: string): asserts value is ChronicTagStatus {
  if (!(CHRONIC_TAG_STATUSES as readonly string[]).includes(value)) {
    throw new Error(`未知的标签状态：${value}`)
  }
}

function assertSource(value: string): asserts value is ChronicTagSource {
  if (!(CHRONIC_TAG_SOURCES as readonly string[]).includes(value)) {
    throw new Error(`未知的标签来源：${value}`)
  }
}

/** 校验并去重同一批导入中的标签（后者覆盖前者，避免同批自相矛盾） */
export function normalizeTagInputs(items: ChronicTagInput[]): ChronicTagInput[] {
  const byTag = new Map<ChronicTagCode, ChronicTagInput>()
  for (const item of items) {
    assertTag(item.tag)
    assertStatus(item.status)
    assertSource(item.source)
    if (item.sourceNote !== undefined && item.sourceNote !== null && typeof item.sourceNote !== 'string') {
      throw new Error('sourceNote 必须是字符串或 null')
    }
    byTag.set(item.tag, {
      tag: item.tag,
      status: item.status,
      source: item.source,
      sourceNote: item.sourceNote ?? null,
    })
  }
  return [...byTag.values()]
}

/**
 * 幂等导入标签：同一 (user, tag) 只保留一行。
 *
 * - 新标签写入候选/确认/否认状态；
 * - 已存在时仅状态、来源、备注有变化才更新，否则计为 unchanged；
 * - 否认不等于删除：保留留痕，但不再作为已确认标签使用。
 */
export async function importChronicTags(
  db: Db,
  userId: string,
  items: ChronicTagInput[],
): Promise<ChronicTagImportResult> {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new Error('userId 不能为空')
  }
  const normalized = normalizeTagInputs(items)
  let inserted = 0
  let updated = 0
  let unchanged = 0

  await db.transaction(async (tx) => {
    for (const item of normalized) {
      const sourceNote = item.sourceNote ?? null
      const decidedAt = item.status === 'candidate' ? null : new Date()

      // 先尝试插入：并发同键由唯一索引兜底（onConflictDoNothing），不抛 23505
      const insertOnce = async () =>
        tx
          .insert(chronicTags)
          .values({
            userId,
            tag: item.tag,
            status: item.status,
            source: item.source,
            sourceNote,
            decidedAt,
          })
          .onConflictDoNothing()
          .returning()
      const insertedRows = await insertOnce()
      if (insertedRows.length > 0) {
        inserted += 1
        continue
      }

      let existing = await tx
        .select()
        .from(chronicTags)
        .where(and(eq(chronicTags.userId, userId), eq(chronicTags.tag, item.tag)))
        .limit(1)
      if (existing.length === 0) {
        // 冲突方事务回滚等极端情况：重试一次插入，仍失败则回读
        const retried = await insertOnce()
        if (retried.length > 0) {
          inserted += 1
          continue
        }
        existing = await tx
          .select()
          .from(chronicTags)
          .where(and(eq(chronicTags.userId, userId), eq(chronicTags.tag, item.tag)))
          .limit(1)
        if (existing.length === 0) {
          throw new Error(`标签并发写入未收敛：${userId}/${item.tag}`)
        }
      }

      const current = existing[0]!
      if (
        current.status === item.status &&
        current.source === item.source &&
        (current.sourceNote ?? null) === sourceNote
      ) {
        unchanged += 1
        continue
      }

      await tx
        .update(chronicTags)
        .set({
          status: item.status,
          source: item.source,
          sourceNote,
          // 状态变更才改确认时刻；仅来源变化时保留原确认时刻
          decidedAt:
            item.status === current.status
              ? current.decidedAt
              : item.status === 'candidate'
                ? null
                : new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(chronicTags.userId, userId), eq(chronicTags.tag, item.tag)))
      updated += 1
    }
  })

  const all = await listChronicTags(db, userId)
  const counts: Record<ChronicTagStatus, number> = { candidate: 0, confirmed: 0, rejected: 0 }
  for (const row of all) counts[row.status] += 1

  return {
    userId,
    total: normalized.length,
    inserted,
    updated,
    unchanged,
    counts,
  }
}

export async function listChronicTags(db: Db, userId: string): Promise<ChronicTagRow[]> {
  const rows = await db
    .select()
    .from(chronicTags)
    .where(eq(chronicTags.userId, userId))
    .orderBy(asc(chronicTags.tag))
  return rows.map((r) => ({
    tag: r.tag,
    status: r.status,
    source: r.source,
    sourceNote: r.sourceNote,
    notDiagnosis: r.notDiagnosis,
    candidateAt: r.candidateAt,
    decidedAt: r.decidedAt,
    updatedAt: r.updatedAt,
  }))
}

/** 已确认标签：候选与否认都不返回，供随访计划与分层使用 */
export async function listConfirmedChronicTags(db: Db, userId: string): Promise<ChronicTagRow[]> {
  const all = await listChronicTags(db, userId)
  return all.filter((r) => r.status === 'confirmed')
}
