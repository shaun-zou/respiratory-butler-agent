/**
 * 提醒强度与频控接口（RE-03，M2-3；FR-MON-08/09、§7.4；AC-11 回归 / AC-18 部分）。
 *
 * GET  /api/reminders/policy  当前生效策略 + 三档分档表 + 一键回默认策略 + 当日配额余量
 * POST /api/reminders/policy  判定一条提醒并幂等落库（重复/并发同键只落 1 行）
 *
 * 口径：
 * - 分级与强度全部确定性：`level` 必须由 `rules/alerts#mapAlertLevel` 给出，本接口不请模型判定；
 * - 静默窗口 = 固定夜间 23:30–07:00 ∪ 用户自定义（BE-08 打通；自定义只能加严，关闭自定义不解除夜间静默）：
 *   LA-1~LA-3 只落库不触达（与 AR-09 不穿透一致）；LA-4 可穿透、每日 ≤1；
 * - 非安全类每日上限取 min(档位上限, dailyAlertBudget=2)，档位不放宽 PRD 硬上限；
 * - 计数 / 去重键 / 时间窗口缺失时决策层一律给 null（响应同名字段也为 null），并按「缺失即沉默」只落库，不补 0；
 * - 只按用户隔离计数，不做任何跨用户比较，也不出诊断性结论。
 *
 * 初始化统一走 `getSeededRuntimeDb()`（M2-2 收口口径），本路由不维护模块级 dbPromise。
 * 提醒设置页与真实推送通道属 FE-03 / BE-08；本路由不新增页面、不发真实推送。
 * 迁移：drizzle/0008_reminder_dispatch.sql（落库表）、drizzle/0009_reminder_quota_slots.sql（配额槽位）、
 * drizzle/0010_reminder_suppress_reason.sql（抑制原因列）；回滚脚本见 drizzle/rollback/ 同名 down.sql。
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
  nextQuietResumeAt,
  reminderWindowOf,
  type ReminderIntensity,
  type ReminderPolicy,
} from '@/lib/rules/reminder-policy'
import {
  dispatchReminder,
  loadReminderQuotaState,
  listReminderDispatches,
} from '@/lib/monitor/reminder-dispatch-store'
import { loadReminderPreference } from '@/lib/monitor/notification-quota'

const INTENSITY_VALUES = REMINDER_INTENSITIES as unknown as [ReminderIntensity, ...ReminderIntensity[]]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
  type: z.string().min(1).max(64).optional(),
  intensity: z.enum(INTENSITY_VALUES).optional(),
  /** 指定「现在」；缺省读 APP_NOW 或系统时间，保证同输入同输出 */
  at: z.string().datetime({ offset: true }).optional(),
})

const Body = z.object({
  level: z.enum(ALERT_LEVELS as unknown as [AlertLevel, ...AlertLevel[]]),
  type: z.string().min(1).max(64),
  /** 触发场景码（夜间穿透白名单按此判定；缺省按不穿透处理） */
  reason: z.string().min(1).max(64).optional(),
  nightDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** 判定时刻；缺省按 APP_NOW / 系统时间 */
  at: z.string().datetime({ offset: true }).optional(),
  quality: z.enum(['A', 'B', 'C', 'D']).default('A'),
  /** 用户提醒频率；缺省读 profile 设置，再缺省回默认档 */
  intensity: z.enum(INTENSITY_VALUES).optional(),
  isSafety: z.boolean().optional(),
  userRejected: z.boolean().optional(),
  /** 用户是否开启强提醒：只影响夜间可穿透时的 30 秒延迟，缺省视为未开启（0 秒） */
  strongAlertEnabled: z.boolean().optional(),
  userId: z.string().min(1).max(120).optional(),
})

async function getDb() {
  return getSeededRuntimeDb()
}

/** 读取用户提醒偏好（频率 + 免打扰窗口）；无档案/字段非法时整体回落缺省 */
async function loadPreference(userId: string) {
  const { db } = await getDb()
  return loadReminderPreference(db, userId)
}

/** 策略 + 分档表 + 一键回默认（同一响应里给全，前端不需要自己抄数值） */
function policyPayload(policy: ReminderPolicy) {
  return {
    policy,
    tiers: REMINDER_INTENSITIES.map((key) => ({ ...INTENSITY_TIERS[key] })),
    defaultPolicy: defaultReminderPolicy(),
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url)
  const parsed = Query.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const q = parsed.data
  const userId = q.userId ?? SEED_USER_ID
  const at = resolveNow(q.at)
  const preference = await loadPreference(userId)
  const frequency = q.intensity ?? preference.frequency

  const { db } = await getDb()
  const state = await loadReminderQuotaState(db, {
    userId,
    type: q.type ?? null,
    at,
    frequency,
    quiet: preference.quiet,
  })
  const recent = await listReminderDispatches(db, { userId, localDate: state.localDate })
  const active = reminderWindowOf(at, state.policy.quietWindow) === 'quiet'
  const resumeAt = nextQuietResumeAt(at, state.policy.quietWindow)

  return NextResponse.json({
    at: at.toISOString(),
    userId,
    ...policyPayload(state.policy),
    quiet: {
      ...state.policy.quietWindow,
      source: state.policy.quietSource,
      enabled: state.policy.quietEnabled,
      night: { ...state.policy.nightWindow },
      active,
      nextResumeAt: resumeAt ? resumeAt.toISOString() : null,
    },
    counts: state.counts,
    remaining: state.remaining,
    urgentRemaining: state.urgentRemaining,
    localDate: state.localDate,
    window: state.window,
    lastDeliveredAt: state.lastDeliveredAt ? state.lastDeliveredAt.toISOString() : null,
    silent: {
      active,
      label: state.policy.quietEnabled
        ? `免打扰时段 ${state.policy.quietWindow.start}–${state.policy.quietWindow.end}；夜间 ${state.policy.nightWindow.start}–${state.policy.nightWindow.end} 恒静默：LA-1~LA-3 只记录不推送；LA-4 每日最多穿透 1 次`
        : `自定义免打扰未设置；夜间 ${state.policy.nightWindow.start}–${state.policy.nightWindow.end} 仍只记录不推送（安全底线）`,
    },
    recent: recent.map((r) => ({ ...r, decidedAt: r.decidedAt.toISOString() })),
    ruleVersion: defaultRegistry.ruleVersion,
    notes: [
      '强度档位只影响「哪些级别可主动打扰、每日上限与渠道」，不改变医学判定与话术。',
      '非安全类每日上限取 min(档位上限, 2)；LA-4 每日 ≤1，安全类不占非安全类预算。',
      '夜间只落库的记录不占日预算；次日日间为另一个去重窗口，可正常触达。',
      '夜间 LA-4 是否穿透只看场景码（ACUTE_SYMPTOM / SELF_HARM / DEVICE_NO_AIRFLOW），不看级别。',
      '强提醒 30 秒延迟只在 strongAlertEnabled=true 时生效；缺省视为未开启（0 秒）。',
      '入参中的 level / isSafety / reason 被视为上游规则输出，本接口不做来源签名校验（BAS / BE-08 前置）。',
    ],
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
  const preference = await loadPreference(userId)
  const frequency = b.intensity ?? preference.frequency

  const { db } = await getDb()
  const result = await dispatchReminder(db, {
    userId,
    level: b.level,
    type: b.type,
    reason: b.reason ?? null,
    nightDate: b.nightDate,
    at,
    quality: b.quality,
    frequency,
    quiet: preference.quiet,
    isSafety: b.isSafety,
    userRejected: b.userRejected,
    strongAlertEnabled: b.strongAlertEnabled,
  })

  return NextResponse.json({
    at: at.toISOString(),
    userId,
    level: result.decision.level,
    deliver: result.decision.deliver,
    recordOnly: result.decision.recordOnly,
    suppressReason: result.decision.suppressReason,
    channels: result.decision.channels,
    window: result.decision.window,
    localDate: result.decision.localDate,
    dedupeKey: result.decision.dedupeKey,
    counts: result.counts,
    /** 夜间 LA-4 的穿透判定（白名单/形态/强提醒延迟）；其余为 null */
    penetration: result.decision.penetration,
    ...policyPayload(result.decision.policy),
    record: result.record,
    ruleVersion: defaultRegistry.ruleVersion,
    /** 只回显规则结论，不做诊断或严重程度判断 */
    copy: result.decision.deliver
      ? '已按当前提醒强度下发；可在提醒设置里一键回到默认。'
      : '本条按频控口径只记录不触达；可在提醒设置里一键回到默认。',
  })
}
