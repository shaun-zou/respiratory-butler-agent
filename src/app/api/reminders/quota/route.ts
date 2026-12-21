/**
 * 通知配额与免打扰接口（BE-08，M2-3；FR-MON-08/09、FR-PREP-08；AC-19）。
 *
 * GET  /api/reminders/quota  当前配额余量 + 免打扰窗口（读 profile 自定义，缺省 23:30–07:00）
 * POST /api/reminders/quota  判定一条提醒并幂等落库，返回判定、配额与「实际是否推送」
 *
 * 口径：
 * - 免打扰读取 `profile.reminder_rules.config.reminder.quiet{Start,End}`；非法/缺失回落 23:30–07:00；
 *   **有效静默 = 固定夜间 23:30–07:00 ∪ 自定义窗口**（2026-12-21 裁决）：自定义只能加严，
 *   关闭自定义（起止相同）或设置不含夜间的时段，夜间 LA-1~LA-3 仍只落库；日间自定义关闭后立即恢复触达；
 * - 超限降级复用 RE-03：强度档位、`dailyCap`、`reminder_quota_slots` 槽位、LA-4 每日 ≤1、
 *   夜间穿透白名单（ACUTE_SYMPTOM / SELF_HARM / DEVICE_NO_AIRFLOW）；自定义窗口内 AR-21 仍不穿透；
 * - 跨设备一致性按可验证范围：计数/去重键/槽位以服务端数据库为准，同一用户多设备共享；
 * - **无真实推送通道**：`channels` 只表示规则允许形态，`push` 恒为 `not_configured`，不声称已推送；
 * - 缺失一律 `null`（时间 / 计数 / 去重键），不写 0；文案不含诊断、因果与跨用户比较。
 *
 * 初始化统一走 `getSeededRuntimeDb()`；本路由不新增页面、不发真实推送、不新增表（无迁移）。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import { ALERT_LEVELS, type AlertLevel } from '@/lib/types'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { resolveNow } from '@/lib/ui/clock'
import {
  INTENSITY_TIERS,
  REMINDER_INTENSITIES,
  defaultReminderPolicy,
  type ReminderIntensity,
  type ReminderPolicy,
} from '@/lib/rules/reminder-policy'
import { listReminderDispatches } from '@/lib/monitor/reminder-dispatch-store'
import {
  dispatchNotification,
  loadNotificationQuotaState,
  loadReminderPreference,
  type NotificationQuotaState,
} from '@/lib/monitor/notification-quota'

const INTENSITY_VALUES = REMINDER_INTENSITIES as unknown as [ReminderIntensity, ...ReminderIntensity[]]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
  type: z.string().min(1).max(64).optional(),
  intensity: z.enum(INTENSITY_VALUES).optional(),
  /** 请求来源设备标识：只回显，不落库（无设备级状态表） */
  deviceId: z.string().min(1).max(120).optional(),
  /** 指定「现在」；缺省读 APP_NOW 或系统时间，保证同输入同输出 */
  at: z.string().datetime({ offset: true }).optional(),
})

const Body = z.object({
  level: z.enum(ALERT_LEVELS as unknown as [AlertLevel, ...AlertLevel[]]),
  type: z.string().min(1).max(64),
  reason: z.string().min(1).max(64).optional(),
  nightDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  at: z.string().datetime({ offset: true }).optional(),
  quality: z.enum(['A', 'B', 'C', 'D']).default('A'),
  /** 显式覆盖强度；缺省读 profile 设置，再缺省回默认档 */
  intensity: z.enum(INTENSITY_VALUES).optional(),
  isSafety: z.boolean().optional(),
  userRejected: z.boolean().optional(),
  strongAlertEnabled: z.boolean().optional(),
  userId: z.string().min(1).max(120).optional(),
  deviceId: z.string().min(1).max(120).optional(),
})

async function getDb() {
  return getSeededRuntimeDb()
}

/** 免打扰说明：只描述规则，不做诊断或因果推断 */
function quietLabel(quiet: NotificationQuotaState['quiet']): string {
  const night = `${quiet.night.start}–${quiet.night.end}`
  const sameAsNight = quiet.start === quiet.night.start && quiet.end === quiet.night.end
  if (quiet.active === null) {
    return `夜间 ${night} 固定静默；判定时刻缺失，无法确定当前是否静默。`
  }
  if (!quiet.enabled) {
    return quiet.active
      ? `自定义免打扰未设置；夜间 ${night} 仍只记录不触达（安全底线），安全类每日最多穿透 1 次。`
      : `自定义免打扰未设置；夜间 ${night} 仍只记录不触达（安全底线）。`
  }
  if (sameAsNight) {
    return quiet.active
      ? `免打扰时段 ${night}：非安全类只记录不触达；安全类每日最多穿透 1 次。`
      : `免打扰时段 ${night}：当前可正常触达。`
  }
  const custom = `${quiet.start}–${quiet.end}`
  if (!quiet.active) {
    return `免打扰时段 ${custom}；夜间 ${night} 恒静默：当前可正常触达。`
  }
  const resume = quiet.nextResumeAt
    ? `${String(quiet.nextResumeAt.getHours()).padStart(2, '0')}:${String(quiet.nextResumeAt.getMinutes()).padStart(2, '0')} 起恢复触达`
    : '免打扰结束后恢复触达'
  return `免打扰时段 ${custom}；夜间 ${night} 恒静默：当前只记录不触达；安全类每日最多穿透 1 次（${resume}）。`
}

function policyPayload(policy: ReminderPolicy) {
  return {
    policy,
    tiers: REMINDER_INTENSITIES.map((key) => ({ ...INTENSITY_TIERS[key] })),
    defaultPolicy: defaultReminderPolicy(),
  }
}

function isoOrNull(value: Date | null): string | null {
  return value ? value.toISOString() : null
}

const NOTES = [
  '有效静默 = 固定夜间 23:30–07:00 ∪ 自定义窗口：自定义只能加严，关闭自定义不解除夜间静默。',
  '自定义窗口内 LA-4 仍只按穿透白名单（ACUTE_SYMPTOM / SELF_HARM / DEVICE_NO_AIRFLOW）判定，AR-21 不穿透。',
  '非安全类每日上限取 min(档位上限, 2)；LA-4 每日 ≤1，安全类不占非安全类预算。',
  '无真实推送通道：channels 只表示规则允许形态，push 恒为 not_configured，不表示已推送。',
  '跨设备一致性以服务端数据库的计数、去重键与配额槽位为准；跨设备推送一致性不可验收（R-8）。',
  '入参 level / isSafety / reason 视为上游规则输出，本接口不做来源签名校验（BAS 前置）。',
]

export async function GET(req: Request) {
  const url = new URL(req.url)
  const parsed = Query.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const q = parsed.data
  const userId = q.userId ?? SEED_USER_ID
  const at = resolveNow(q.at)

  const { db } = await getDb()
  const preference = await loadReminderPreference(db, userId)
  const overridden = q.intensity
    ? { ...preference, frequency: q.intensity }
    : preference
  const state = await loadNotificationQuotaState(db, {
    userId,
    type: q.type ?? null,
    at,
    preference: overridden,
  })
  const recent = await listReminderDispatches(db, { userId, localDate: state.localDate })

  return NextResponse.json({
    at: at.toISOString(),
    userId,
    deviceId: q.deviceId ?? null,
    ...policyPayload(state.policy),
    quiet: {
      ...state.quiet,
      label: quietLabel(state.quiet),
      nextResumeAt: isoOrNull(state.quiet.nextResumeAt),
    },
    counts: state.counts,
    remaining: state.remaining,
    urgentRemaining: state.urgentRemaining,
    localDate: state.localDate,
    window: state.window,
    lastDeliveredAt: isoOrNull(state.lastDeliveredAt),
    push: state.push,
    consistency: state.consistency,
    device: { id: q.deviceId ?? null, persisted: false },
    recent: recent.map((r) => ({ ...r, decidedAt: r.decidedAt.toISOString() })),
    ruleVersion: defaultRegistry.ruleVersion,
    notes: NOTES,
  })
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data
  const userId = b.userId ?? SEED_USER_ID
  const at = resolveNow(b.at)

  const { db } = await getDb()
  const result = await dispatchNotification(db, {
    userId,
    level: b.level,
    type: b.type,
    reason: b.reason ?? null,
    nightDate: b.nightDate,
    at,
    quality: b.quality,
    intensity: b.intensity ?? null,
    isSafety: b.isSafety,
    userRejected: b.userRejected,
    strongAlertEnabled: b.strongAlertEnabled,
    deviceId: b.deviceId ?? null,
  })
  const { decision } = result.dispatch

  return NextResponse.json({
    at: at.toISOString(),
    userId,
    deviceId: b.deviceId ?? null,
    level: decision.level,
    deliver: decision.deliver,
    recordOnly: decision.recordOnly,
    suppressReason: decision.suppressReason,
    /** 规则允许的触达形态；push 未接入，不代表已推送 */
    channels: decision.channels,
    window: decision.window,
    localDate: decision.localDate,
    dedupeKey: decision.dedupeKey,
    counts: result.dispatch.counts,
    remaining: result.quota.remaining,
    urgentRemaining: result.quota.urgentRemaining,
    penetration: decision.penetration,
    quiet: {
      ...result.quota.quiet,
      label: quietLabel(result.quota.quiet),
      nextResumeAt: isoOrNull(result.quota.quiet.nextResumeAt),
    },
    ...policyPayload(result.quota.policy),
    record: result.dispatch.record,
    delivery: result.delivery,
    push: result.quota.push,
    consistency: result.quota.consistency,
    device: result.device,
    ruleVersion: defaultRegistry.ruleVersion,
    /** 只回显规则结论与实际完成情况，不做诊断或严重程度判断；不指向未交付的设置页 */
    copy: decision.deliver
      ? result.delivery.inApp
        ? '已生成站内触达记录；推送通道未接入，未实际推送。'
        : '已按当前规则生成触达记录；推送通道未接入，未实际推送。'
      : result.dispatch.record.recorded
        ? '本条按频控口径只记录、不触达；免打扰结束或配额恢复后可按规则再次判定。'
        : '本条按频控口径未触达，也未落库；配额恢复或冷却结束后可按规则再次判定。',
    notes: NOTES,
  })
}
