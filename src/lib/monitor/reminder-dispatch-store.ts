/**
 * RE-03 提醒频控落库与配额计数（M2-3；FR-MON-08/09、§7.4）。
 *
 * 职责边界：
 * - 记录「已触达」与「夜间只落库」两类最终动作，供跨请求 / 跨设备频控计数与复核；
 * - 计数窗口固定为本地日 [00:00, 次日 00:00)，静默窗口 23:30–07:00 内只落库、不计数；
 * - 去重键 `userId|type|nightDate|localDate|window` 由 rules/reminder-policy 提供，
 *   唯一索引兜底：重复请求幂等、并发同键只落 1 行；
 * - 计数 / 键 / 时间任一无法确定时返回 `null`，由决策层按「缺失即沉默」处理，不补 0。
 *
 * 本模块不改 `decideDelivery` 语义、不改阈值数值、不改 AR-09 夜间不穿透与血氧去重；
 * 被档位/预算/冷却抑制的过程不落本表（由 BE-08 配额服务与埋点承接），避免占用去重键。
 *
 * 展示、提醒设置页与真实推送通道属 FE-03 / BE-08，本层不实现。
 */

import { and, desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { reminderDispatchRecords, reminderQuotaSlots } from '@/lib/db/schema'
import type { AlertLevel, DataQuality } from '@/lib/types'
import { defaultRegistry } from '@/lib/rules/thresholds'
import type { ReminderFrequency } from '@/lib/profile/config'
import {
  decideReminder,
  reminderDayKey,
  reminderWindowOf,
  resolveReminderPolicy,
  type ReminderChannel,
  type ReminderCounts,
  type ReminderDecision,
  type ReminderPolicy,
  type ReminderSuppressReason,
  type ReminderWindow,
  type ResolvedReminderQuiet,
} from '@/lib/rules/reminder-policy'

/** 落库动作：delivered 已触达；recorded 夜间只落库；missing 输入缺失留痕（不计配额） */
export const REMINDER_RECORD_DECISIONS = ['delivered', 'recorded', 'missing'] as const
export type ReminderRecordDecision = (typeof REMINDER_RECORD_DECISIONS)[number]

export interface ReminderCountQuery {
  userId: string
  /** 同类合并计数的类型；不传时 `sameTypeToday` 为 null */
  type?: string | null
  at: Date
}

/**
 * 读取当日频控计数（本地日窗口）。
 *
 * - 只统计 `decision=delivered`：夜间只落库的 recorded 行不占用日预算（§7.4）；
 * - LA-4 单独计数（每日穿透上限 1），与安全类豁免日预算的口径一致；
 * - 时间为非法值或用户为空时返回全 null，不返回 0。
 */
export async function loadReminderCounts(
  db: Db,
  query: ReminderCountQuery,
): Promise<ReminderCounts> {
  const localDate = reminderDayKey(query.at)
  const userId = query.userId?.trim() ?? ''
  if (!localDate || userId === '') {
    return { deliveredToday: null, urgentToday: null, sameTypeToday: null }
  }

  const rows = await db
    .select({ alertType: reminderDispatchRecords.alertType, alertLevel: reminderDispatchRecords.alertLevel })
    .from(reminderDispatchRecords)
    .where(
      and(
        eq(reminderDispatchRecords.userId, userId),
        eq(reminderDispatchRecords.localDate, localDate),
        eq(reminderDispatchRecords.decision, 'delivered'),
      ),
    )

  const nonUrgent = rows.filter((r) => r.alertLevel !== 'LA-4')
  const type = typeof query.type === 'string' ? query.type.trim() : ''
  return {
    deliveredToday: nonUrgent.length,
    urgentToday: rows.length - nonUrgent.length,
    sameTypeToday: type === '' ? null : nonUrgent.filter((r) => r.alertType === type).length,
  }
}

/** 同类上次触达时刻（冷却判定）；无记录或输入非法时为 null */
export async function loadLastDeliveredAt(
  db: Db,
  query: { userId: string; type: string },
): Promise<Date | null> {
  const userId = query.userId?.trim() ?? ''
  const type = query.type?.trim() ?? ''
  if (userId === '' || type === '') return null
  const rows = await db
    .select({ decidedAt: reminderDispatchRecords.decidedAt })
    .from(reminderDispatchRecords)
    .where(
      and(
        eq(reminderDispatchRecords.userId, userId),
        eq(reminderDispatchRecords.alertType, type),
        eq(reminderDispatchRecords.decision, 'delivered'),
      ),
    )
    .orderBy(desc(reminderDispatchRecords.decidedAt))
    .limit(1)
  return rows[0]?.decidedAt ?? null
}

export interface ReminderQuotaState {
  localDate: string | null
  /** 当日非安全类剩余条数；计数缺失（null）时为 null，不写 0 */
  remaining: number | null
  counts: ReminderCounts
  /** 当日 LA-4 剩余穿透次数 */
  urgentRemaining: number | null
  policy: ReminderPolicy
  window: ReminderWindow | null
  lastDeliveredAt: Date | null
}

/** 配额快照（只读，不落库），供路由与设置页复核 */
export async function loadReminderQuotaState(
  db: Db,
  input: {
    userId: string
    type?: string | null
    at: Date
    frequency?: ReminderFrequency | null
    /** 用户自定义免打扰窗口（BE-08）；缺省按 23:30–07:00 */
    quiet?: ResolvedReminderQuiet | null
  },
): Promise<ReminderQuotaState> {
  const policy = resolveReminderPolicy(input.frequency ?? null, undefined, input.quiet ?? null)
  const counts = await loadReminderCounts(db, {
    userId: input.userId,
    type: input.type ?? null,
    at: input.at,
  })
  const lastDeliveredAt =
    input.type && input.type.trim() !== ''
      ? await loadLastDeliveredAt(db, { userId: input.userId, type: input.type })
      : null
  const window = reminderWindowOf(input.at, policy.quietWindow)
  return {
    localDate: reminderDayKey(input.at),
    remaining: counts.deliveredToday === null ? null : Math.max(0, policy.dailyCap - counts.deliveredToday),
    counts,
    urgentRemaining:
      counts.urgentToday === null ? null : Math.max(0, policy.urgentDailyCap - counts.urgentToday),
    policy,
    window,
    lastDeliveredAt,
  }
}

export interface DispatchReminderInput {
  userId: string
  level: AlertLevel
  type: string
  /** 触发场景码（夜间穿透白名单按此判定）；缺失按不穿透处理 */
  reason?: string | null
  nightDate: string
  at: Date
  quality: DataQuality
  /** 用户提醒频率设置；缺省按默认档 */
  frequency?: ReminderFrequency | null
  isSafety?: boolean
  userRejected?: boolean
  /** 用户是否开启强提醒：只影响夜间可穿透时的 30 秒延迟（未传=未开启） */
  strongAlertEnabled?: boolean
  /** 用户自定义免打扰设置（BE-08）；缺省与 RE-03 一致按 23:30–07:00 */
  quiet?: ResolvedReminderQuiet | null
}

export interface ReminderRecordOutcome {
  /** inserted 新落一行；duplicate 同键已有记录（重复/并发）；skipped 本次无需落库 */
  action: 'inserted' | 'duplicate' | 'skipped'
  recorded: boolean
  duplicate: boolean
  id: number | null
  /** 落库行对应的最终动作；未落库为 null */
  decision: ReminderRecordDecision | null
}

export interface DispatchReminderResult {
  decision: ReminderDecision
  record: ReminderRecordOutcome
  /** 本次判定使用的计数（判定前后的并发窗口以本值为准，便于复核） */
  counts: ReminderCounts
}

async function readByKey(
  db: Db,
  key: string,
): Promise<{ id: number; decision: string; suppressReason: string | null } | null> {
  const rows = await db
    .select({
      id: reminderDispatchRecords.id,
      decision: reminderDispatchRecords.decision,
      suppressReason: reminderDispatchRecords.suppressReason,
    })
    .from(reminderDispatchRecords)
    .where(eq(reminderDispatchRecords.dedupeKey, key))
    .limit(1)
  return rows[0] ?? null
}

/**
 * 同键重放时的收敛决策（P2-1）：原因可追溯，直接回放落库行的 `suppress_reason`。
 *
 * - `recorded` + `not_penetrable` 的行重放仍回 `not_penetrable`，不回落成 `silent`；
 * - `missing` 行重放回 `missing`；`delivered` 行重放按同类合并回 `merge`。
 */
function settleDuplicate(
  decision: ReminderDecision,
  existing: { decision: string; suppressReason: string | null },
): ReminderDecision {
  const reason: ReminderSuppressReason =
    existing.decision === 'delivered'
      ? 'merge'
      : ((existing.suppressReason as ReminderSuppressReason | null) ??
        (existing.decision === 'missing' ? 'missing' : 'silent'))
  return { ...decision, deliver: false, recordOnly: true, suppressReason: reason, channels: [] }
}

/**
 * 提醒触达决策 + 幂等落库（M2-3 复核 P1-2/P1-3）。
 *
 * 落库范围：
 * - `deliver=true` → `decision=delivered`，抢占一个配额槽位，计入当日预算；
 * - 静默窗口内 LA-1~LA-3 → `decision=recorded`，不计数、不触达（夜间只落库）；
 * - 输入缺失 → `decision=missing`，留痕但不计入 delivered 配额（P1-3）；
 *   同一键先 missing、后质量恢复为 A 时允许升级为 delivered（删旧行重抢槽位，P2-2）；
 * - 其余抑制（预算/冷却/合并/档位/不穿透）不落库，只回显给调用方与埋点。
 *
 * 并发正确性（P1-2）：判定、槽位抢占与落库在同一事务内完成；
 * 非安全类槽位 1..dailyCap、LA-4 槽位 1..urgentPenetrationDailyMax，
 * 由唯一索引 `reminder_quota_slot_unique` 决定胜负，因此不同键并发也不会超发。
 * 进程内再用串行队列兜一层（PGlite 单连接不保证并发事务语义；Postgres 多连接仍以唯一约束为准）。
 *
 * 重复或并发同键：第二次起返回 `duplicate=true`，不重复计数、不重复触达。
 */
export async function dispatchReminder(
  db: Db,
  input: DispatchReminderInput,
): Promise<DispatchReminderResult> {
  return withDispatchQueue(() => dispatchInTransaction(db, input))
}

/** 进程内串行队列：避免 PGlite 单连接上并发事务相互穿插 */
let dispatchTail: Promise<unknown> = Promise.resolve()

function withDispatchQueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = dispatchTail.then(fn, fn)
  dispatchTail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

async function dispatchInTransaction(db: Db, input: DispatchReminderInput): Promise<DispatchReminderResult> {
  const policy = resolveReminderPolicy(input.frequency ?? null, undefined, input.quiet ?? null)

  return db.transaction(async (trx) => {
    // 事务内统一用同一个连接读写，计数与抢占看到的是同一快照
    const tx = trx as unknown as Db
    const counts = await loadReminderCounts(tx, { userId: input.userId, type: input.type, at: input.at })
    const lastDeliveredAt = await loadLastDeliveredAt(tx, { userId: input.userId, type: input.type })

    const decision = decideReminder(
      {
        userId: input.userId,
        level: input.level,
        type: input.type,
        reason: input.reason ?? null,
        nightDate: input.nightDate,
        at: input.at,
        quality: input.quality,
        isSafety: input.isSafety,
        strongAlertEnabled: input.strongAlertEnabled === true,
      },
      { counts, lastDeliveredAt, userRejected: input.userRejected, policy },
    )

    // 同一去重键已有记录：重复请求直接收敛，不重复计数、不重复触达。
    // 例外（P2-2）：先 `missing`（如质量 C）后质量恢复为 A 时，允许升级为 delivered——
    // 删掉缺失去重行后按新品重新抢配额槽位，保证「缺失不留永久占键」。
    if (decision.dedupeKey !== null) {
      const existing = await readByKey(tx, decision.dedupeKey)
      if (existing !== null) {
        if (!(existing.decision === 'missing' && decision.deliver)) {
          return {
            decision: settleDuplicate(decision, existing),
            record: {
              action: 'duplicate' as const,
              recorded: false,
              duplicate: true,
              id: existing.id,
              decision: existing.decision as ReminderRecordDecision,
            },
            counts,
          }
        }
        await tx.delete(reminderDispatchRecords).where(eq(reminderDispatchRecords.id, existing.id))
      }
    }

    let finalDecision = decision
    let claimedSlot: { slotKind: 'non_safety' | 'urgent'; slotNo: number } | null = null

    // 配额抢占：只有抢到槽位才允许落 delivered，避免并发不同键超发
    if (finalDecision.deliver) {
      const slotKind: 'non_safety' | 'urgent' = finalDecision.level === 'LA-4' ? 'urgent' : 'non_safety'
      const cap = slotKind === 'urgent' ? policy.urgentDailyCap : policy.dailyCap
      const slotNo = await claimQuotaSlot(tx, {
        userId: input.userId,
        localDate: finalDecision.localDate as string,
        slotKind,
        cap,
        dedupeKey: finalDecision.dedupeKey,
        at: input.at,
      })
      if (slotNo === null) {
        finalDecision = {
          ...finalDecision,
          deliver: false,
          recordOnly: true,
          suppressReason: slotKind === 'urgent' ? 'urgent_cap' : 'budget',
          channels: [],
          // P2-3：槽位抢不到即最终不穿透，穿透结论必须同步收敛，不能出现 urgent_cap 仍 penetrate=true
          penetration: finalDecision.penetration
            ? {
                ...finalDecision.penetration,
                penetrate: false,
                suppressedReason: 'daily_cap',
                allowedForms: [],
                strongAlertDelaySeconds: 0,
              }
            : null,
        }
      } else {
        claimedSlot = { slotKind, slotNo }
      }
    }

    const shouldPersist =
      finalDecision.deliver ||
      finalDecision.suppressReason === 'silent' ||
      finalDecision.suppressReason === 'not_penetrable' ||
      finalDecision.suppressReason === 'missing'
    if (!shouldPersist) {
      return {
        decision: finalDecision,
        record: { action: 'skipped' as const, recorded: false, duplicate: false, id: null, decision: null },
        counts,
      }
    }

    const finalKind: ReminderRecordDecision = finalDecision.deliver
      ? 'delivered'
      : finalDecision.suppressReason === 'missing'
        ? 'missing'
        : 'recorded'
    const channels: ReminderChannel[] = finalDecision.deliver ? finalDecision.channels : []

    // 时间缺失时没有去重键：无法留痕到去重表，直接回显（由调用方日志承接）
    if (finalDecision.dedupeKey === null || finalDecision.localDate === null || finalDecision.window === null) {
      return {
        decision: finalDecision,
        record: { action: 'skipped' as const, recorded: false, duplicate: false, id: null, decision: null },
        counts,
      }
    }

    const inserted = await tx
      .insert(reminderDispatchRecords)
      .values({
        userId: input.userId.trim(),
        alertType: input.type.trim(),
        alertLevel: input.level,
        nightDate: input.nightDate.trim(),
        localDate: finalDecision.localDate,
        window: finalDecision.window,
        intensity: policy.intensity,
        decision: finalKind,
        // P2-1：抑制原因一并落库，重放与复核都能看到「为什么只落库」
        suppressReason: finalDecision.deliver ? null : finalDecision.suppressReason,
        dedupeKey: finalDecision.dedupeKey,
        channels,
        ruleVersion: defaultRegistry.ruleVersion,
        decidedAt: input.at,
      })
      .onConflictDoNothing({ target: reminderDispatchRecords.dedupeKey })
      .returning({ id: reminderDispatchRecords.id })

    if (inserted.length > 0) {
      return {
        decision: finalDecision,
        record: {
          action: 'inserted' as const,
          recorded: true,
          duplicate: false,
          id: inserted[0]?.id ?? null,
          decision: finalKind,
        },
        counts,
      }
    }

    // 唯一键冲突：并发同键。已触达的再触达按「同类合并」收敛，夜间只落库保持静默口径。
    // 本次抢到的槽位必须释放，避免同键重放白占一条日预算。
    if (claimedSlot !== null) {
      await tx
        .delete(reminderQuotaSlots)
        .where(
          and(
            eq(reminderQuotaSlots.userId, input.userId.trim()),
            eq(reminderQuotaSlots.localDate, finalDecision.localDate as string),
            eq(reminderQuotaSlots.slotKind, claimedSlot.slotKind),
            eq(reminderQuotaSlots.slotNo, claimedSlot.slotNo),
          ),
        )
    }
    const existing = finalDecision.dedupeKey === null ? null : await readByKey(tx, finalDecision.dedupeKey)
    const settled: ReminderDecision = existing
      ? settleDuplicate(finalDecision, existing)
      : { ...finalDecision, deliver: false, recordOnly: true, suppressReason: 'merge', channels: [] }
    return {
      decision: settled,
      record: {
        action: 'duplicate' as const,
        recorded: false,
        duplicate: true,
        id: existing?.id ?? null,
        decision: (existing?.decision as ReminderRecordDecision | undefined) ?? finalKind,
      },
      counts,
    }
  })
}

/**
 * 抢占一个配额槽位：从 1 开始递增尝试，`onConflictDoNothing` 命中即说明该槽已被占用。
 * 返回抢到的槽位号；全部占满返回 null（由调用方转成 budget / urgent_cap 抑制）。
 */
async function claimQuotaSlot(
  tx: Db,
  input: {
    userId: string
    localDate: string
    slotKind: 'non_safety' | 'urgent'
    cap: number
    dedupeKey: string | null
    at: Date
  },
): Promise<number | null> {
  for (let slotNo = 1; slotNo <= input.cap; slotNo += 1) {
    const claimed = await tx
      .insert(reminderQuotaSlots)
      .values({
        userId: input.userId.trim(),
        localDate: input.localDate,
        slotKind: input.slotKind,
        slotNo,
        dedupeKey: input.dedupeKey,
        claimedAt: input.at,
      })
      .onConflictDoNothing({
        target: [
          reminderQuotaSlots.userId,
          reminderQuotaSlots.localDate,
          reminderQuotaSlots.slotKind,
          reminderQuotaSlots.slotNo,
        ],
      })
      .returning({ id: reminderQuotaSlots.id })
    if (claimed.length > 0) return slotNo
  }
  return null
}

/** 读取某用户某本地日的落库记录（复核用；只读，不参与判定） */
export async function listReminderDispatches(
  db: Db,
  query: { userId: string; localDate?: string | null },
): Promise<
  Array<{
    id: number
    alertType: string
    alertLevel: string
    nightDate: string
    localDate: string
    window: string
    intensity: string
    decision: string
    /** 抑制原因（P2-1）：delivered 行为 null，recorded/missing 行给出 silent / not_penetrable / missing */
    suppressReason: string | null
    channels: string[]
    ruleVersion: string
    decidedAt: Date
  }>
> {
  const filters = [eq(reminderDispatchRecords.userId, query.userId.trim())]
  if (query.localDate) filters.push(eq(reminderDispatchRecords.localDate, query.localDate))
  const rows = await db
    .select()
    .from(reminderDispatchRecords)
    .where(and(...filters))
    .orderBy(desc(reminderDispatchRecords.decidedAt))
  return rows.map((r) => ({
    id: r.id,
    alertType: r.alertType,
    alertLevel: r.alertLevel,
    nightDate: r.nightDate,
    localDate: r.localDate,
    window: r.window,
    intensity: r.intensity,
    decision: r.decision,
    suppressReason: r.suppressReason ?? null,
    channels: r.channels ?? [],
    ruleVersion: r.ruleVersion,
    decidedAt: r.decidedAt,
  }))
}
