/**
 * 血氧联动落库与跨请求去重（BE-02，M2-1；PRD AR-09 / AR-10，M2 范围 S3）。
 *
 * 口径（以 docs/m2/m2-task-breakdown.md 的 BE-02 为准）：
 * - 去重键固定为 `deviceSn|治疗夜|spo2_low`（由 rules/spo2-link 提供），窗口 24 小时；
 * - 同一治疗夜重复请求返回 duplicate，且不重复触达、不重复埋点；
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
  /** 24h 窗口内同一去重键已有记录（不得重复触达/埋点） */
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

/**
 * 落库本次联动结果。
 *
 * - linked：写入 delivered=true，供后续请求判定 duplicate；
 * - night_record_only：写入 delivered=false（夜间只落库）；同夜已有记录即视为 duplicate；
 * - 其余（below_threshold / unsupported / parse_error / no_samples / acute_priority）不落库。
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
  // RE-02 已按 history 判为 duplicate：不重复落库，也不重复埋点
  if (status === 'duplicate') {
    return { ...base, action: 'duplicate', duplicate: true }
  }
  if ((status !== 'linked' && status !== 'night_record_only') || d.minutes === null) {
    return base
  }

  const windowStart = spo2LinkWindowStart(input.at, input.windowHours)
  const existing = await db
    .select({ id: spo2LinkRecords.id, delivered: spo2LinkRecords.delivered })
    .from(spo2LinkRecords)
    .where(
      and(eq(spo2LinkRecords.dedupeKey, d.dedupeKey), gt(spo2LinkRecords.decidedAt, windowStart)),
    )

  // 日间联动去重只看已触达记录（夜间只落库不阻挡次日置顶）；
  // 夜间只落库同夜已有任意记录即不再重复落库。
  const blocker =
    status === 'linked'
      ? existing.find((r) => r.delivered)
      : existing[0]
  if (blocker) {
    return {
      ...base,
      action: 'duplicate',
      duplicate: true,
      id: blocker.id,
    }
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
    .returning({ id: spo2LinkRecords.id })

  return {
    ...base,
    action: 'inserted',
    recorded: true,
    delivered,
    id: inserted[0]?.id ?? null,
  }
}

/**
 * 落库结果回填到判定对象：同一治疗夜已落库的夜间记录再次请求时对外显示 duplicate。
 *
 * 只替换出口相关字段，不改变 minutes / ruleId / level / threshold 等判定结果，
 * 88 / 12 阈值、夜间不穿透与急性症状优先仍由 decideSpo2Link 决定。
 */
export function applySpo2LinkRecord(
  decision: Spo2LinkDecision,
  outcome: Spo2LinkRecordOutcome,
): Spo2LinkDecision {
  if (!outcome.duplicate || decision.status !== 'night_record_only') return decision
  return {
    ...decision,
    status: 'duplicate',
    reason: 'dedupe',
    surface: null,
    deliver: false,
    recordOnly: true,
  }
}
