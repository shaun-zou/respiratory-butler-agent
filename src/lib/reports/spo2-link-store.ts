/**
 * 血氧联动落库与跨请求去重（BE-02，M2-1；PRD AR-09 / AR-10，M2 范围 S3）。
 *
 * 口径（以 docs/m2/m2-task-breakdown.md 的 BE-02 为准，复核后定稿）：
 * - 去重键固定为 `deviceSn|治疗夜|spo2_low`（由 rules/spo2-link 提供）；
 * - 同一治疗夜**永久只触达一次**：唯一索引 `spo2_link_dedupe(dedupe_key)` 兜底，
 *   超过 24h 规则层仍可能返回 linked（RE-02 只看历史窗口），但落库层一律 duplicate、
 *   不再发 delivered 事件；摘要卡片仍可见（record.delivered=true），只是不重复触达；
 * - 夜间命中只落库（delivered=false），次日摘要才置顶；不新增推送通道；
 * - 真实 deviceSn：多设备家庭按设备隔离，不使用占位 local。
 *
 * 本模块只做落库与历史读取，不改 RE-02 的判定语义（88 / 12、夜间不穿透、急性症状优先），
 * 也不改 guard/ 的确定性判定。
 */

import { and, eq, gt } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { spo2LinkRecords } from '@/lib/db/schema'
import {
  SPO2_LINK_DEDUPE_HOURS,
  SPO2_LINK_RULE_ID,
  spo2LinkDedupeKey,
  type Spo2LinkDecision,
  type Spo2LinkHistoryEntry,
} from '@/lib/rules/spo2-link'

const HOUR_MS = 3600000

/** 落库动作：inserted 新落一条；duplicate 窗口内已有记录；skipped 本次无需落库 */
export type Spo2LinkRecordAction = 'inserted' | 'duplicate' | 'skipped'

export interface Spo2LinkRecordOutcome {
  action: Spo2LinkRecordAction
  /** 本次是否真的写入新记录 */
  recorded: boolean
  /** 同一去重键已有记录（同一治疗夜已触达/已落库，不得重复触达/埋点） */
  duplicate: boolean
  /** 是否真的触达；夜间只落库为 false */
  delivered: boolean
  id: number | null
  key: string
  at: string
}

/** 去重窗口起点：严格晚于该时刻的记录才算窗口内（与 RE-02 的 `< 24h` 一致） */
export function spo2LinkWindowStart(at: Date, windowHours = SPO2_LINK_DEDUPE_HOURS): Date {
  return new Date(at.getTime() - windowHours * HOUR_MS)
}

/**
 * 读取同一设备、同一治疗夜、24h 窗口内**已触达**的联动记录，供 decideSpo2Link 去重。
 *
 * 只取 delivered=true：夜间只落库的记录不代表已触达，次日摘要仍应置顶。
 */
export async function loadSpo2LinkHistory(
  db: Db,
  input: { deviceSn: string; nightDate: string; at: Date; windowHours?: number },
): Promise<Spo2LinkHistoryEntry[]> {
  const key = spo2LinkDedupeKey(input.nightDate, input.deviceSn)
  const rows = await db
    .select({ key: spo2LinkRecords.dedupeKey, at: spo2LinkRecords.decidedAt })
    .from(spo2LinkRecords)
    .where(
      and(
        eq(spo2LinkRecords.dedupeKey, key),
        eq(spo2LinkRecords.delivered, true),
        gt(spo2LinkRecords.decidedAt, spo2LinkWindowStart(input.at, input.windowHours)),
      ),
    )
  return rows.map((r) => ({ key: r.key, at: r.at }))
}

export interface RecordSpo2LinkInput {
  decision: Spo2LinkDecision
  /** 真实设备序列号（多设备家庭按设备隔离） */
  deviceSn: string
  userId: string
  /** 治疗夜标识（与去重键同源） */
  nightDate: string
  at: Date
  windowHours?: number
}

interface ExistingLinkRow {
  id: number
  delivered: boolean
}

async function readByKey(db: Db, key: string): Promise<ExistingLinkRow | null> {
  const rows = await db
    .select({ id: spo2LinkRecords.id, delivered: spo2LinkRecords.delivered })
    .from(spo2LinkRecords)
    .where(eq(spo2LinkRecords.dedupeKey, key))
    .limit(1)
  return rows[0] ?? null
}

/**
 * 落库本次联动结果（跨请求/并发去重）。
 *
 * 唯一索引 `spo2_link_dedupe(dedupe_key)` 兜底：插入冲突即视为同一治疗夜已有记录。
 * - linked：插入 delivered=true；若已存在「夜间只落库」的同一行，则原子升级为 delivered=true；
 * - night_record_only：插入 delivered=false（夜间只落库），已存在即 duplicate；
 * - 其余（below_threshold / unsupported / parse_error / no_samples / acute_priority）不落库；
 * - duplicate：回读已有行以保留 delivered 事实（供摘要卡片继续展示），不重复落库。
 * 只有真正插入或升级成功时 `recorded=true`，调用方据此才允许发埋点（P1）。
 */
export async function recordSpo2Link(
  db: Db,
  input: RecordSpo2LinkInput,
): Promise<Spo2LinkRecordOutcome> {
  const d = input.decision
  const base: Spo2LinkRecordOutcome = {
    action: 'skipped',
    recorded: false,
    duplicate: false,
    delivered: false,
    id: null,
    key: d.dedupeKey,
    at: input.at.toISOString(),
  }

  const status = d.status
  // RE-02 已按 history 判为 duplicate：不重复落库，也不重复埋点；回读用于保留展示口径
  if (status === 'duplicate') {
    const existing = await readByKey(db, d.dedupeKey)
    return {
      ...base,
      action: 'duplicate',
      duplicate: true,
      delivered: existing?.delivered ?? false,
      id: existing?.id ?? null,
    }
  }
  if ((status !== 'linked' && status !== 'night_record_only') || d.minutes === null) {
    return base
  }

  const delivered = status === 'linked'
  const inserted = await db
    .insert(spo2LinkRecords)
    .values({
      userId: input.userId,
      deviceSn: input.deviceSn,
      nightDate: input.nightDate,
      dedupeKey: d.dedupeKey,
      ruleId: d.ruleId ?? 'AR-09',
      alertLevel: d.level ?? 'LA-3',
      surface: d.surface ?? 'night_record_only',
      status,
      delivered,
      minutes: d.minutes,
      decidedAt: input.at,
    })
    .onConflictDoNothing({ target: spo2LinkRecords.dedupeKey })
    .returning({ id: spo2LinkRecords.id })

  if (inserted.length > 0) {
    return {
      ...base,
      action: 'inserted',
      recorded: true,
      delivered,
      id: inserted[0]?.id ?? null,
    }
  }

  // 唯一键冲突：同一治疗夜已有记录（可能是并发写入，也可能是夜间只落库的旧行）
  const existing = await readByKey(db, d.dedupeKey)
  if (existing === null) {
    return { ...base, action: 'duplicate', duplicate: true }
  }

  // 夜间只落库 → 日间置顶：把同一行原子升级为已触达（条件更新保证并发下只成功一次）
  if (status === 'linked' && !existing.delivered) {
    const promoted = await db
      .update(spo2LinkRecords)
      .set({
        delivered: true,
        surface: d.surface ?? 'morning_digest',
        status: 'linked',
        ruleId: d.ruleId ?? 'AR-09',
        alertLevel: d.level ?? 'LA-3',
        minutes: d.minutes,
        decidedAt: input.at,
      })
      .where(and(eq(spo2LinkRecords.id, existing.id), eq(spo2LinkRecords.delivered, false)))
      .returning({ id: spo2LinkRecords.id })

    if (promoted.length > 0) {
      return {
        ...base,
        action: 'inserted',
        recorded: true,
        delivered: true,
        id: promoted[0]?.id ?? null,
      }
    }
  }

  return {
    ...base,
    action: 'duplicate',
    duplicate: true,
    delivered: existing.delivered,
    id: existing.id,
  }
}

/**
 * 对话链路是否需要处理血氧联动（P2-1 / 复核 P1）：
 * - 日间已把 AR-09 话术给到用户 → 落 delivered=true；
 * - 夜间命中 → 落 delivered=false（夜间只落库，不触达），次日摘要仍可联动；
 * - 同夜重复（duplicate）→ 只回读已有行，让响应能带 record.duplicate=true，但不落库、不触达。
 */
export function shouldHandleChatSpo2Link(
  decision: Spo2LinkDecision | null | undefined,
  ruleIds: readonly string[],
): boolean {
  if (!decision) return false
  if (decision.status === 'duplicate') return true
  if (decision.status === 'night_record_only') return true
  return decision.status === 'linked' && ruleIds.includes(SPO2_LINK_RULE_ID)
}

/**
 * 落库结果回填到判定对象：本次请求没有真正触达（落库层判定 duplicate）时，
 * 对外统一显示 duplicate，避免把并发/刷新请求算成第二次触达。
 *
 * 只替换出口相关字段，不改变 minutes / ruleId / level / threshold 等判定结果，
 * 88 / 12 阈值、夜间不穿透与急性症状优先仍由 decideSpo2Link 决定。
 */
export function applySpo2LinkRecord(
  decision: Spo2LinkDecision,
  outcome: Spo2LinkRecordOutcome,
): Spo2LinkDecision {
  if (!outcome.duplicate) return decision
  if (decision.status !== 'night_record_only' && decision.status !== 'linked') return decision
  return {
    ...decision,
    status: 'duplicate',
    reason: 'dedupe',
    surface: null,
    deliver: false,
    recordOnly: true,
  }
}
