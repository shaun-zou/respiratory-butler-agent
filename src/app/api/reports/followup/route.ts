/**
 * 报告内追问下钻接口（BE-06；FR-RPT-08 / M2 范围 S4）。
 *
 * POST /api/reports/followup
 *
 * 职责：
 * - 以报告为上下文承接追问：取最近 14 个治疗夜（与周报/对比基线同源），回答引用当前报告数据与口径，
 *   并返回可回到原指标的 `anchor`（页面路径 + 图表锚点）；
 * - 越界（诊断/用药/参数/疗效/替代医生）走既有 LB 拒答，高危症状走 L0，判定不交给模型；
 * - 超出报告范围的追问返回统一入口（`outOfReport`），不在报告内另建对话体系；
 * - 连续 2 轮未解决给 2–3 个候选动作卡；
 * - 报告 >30 天仍追问：说明时效并按最新报告重取（`stale`）；
 * - 人群对比只走 user_ask：样本门槛 100、来源不可标注降级与 BE-03 一致（D-9 未确认 → 恒降级）；
 * - 追问事件带 `followup_id` 幂等，`followup_action` 显式 unknown，观测到动作后回填 action_taken，
 *   新一轮开始把上一轮回填为 no_action；
 * - `device` 必须已登记且与显式 `user` 归属一致，禁止任意序列号查询他人报告。
 *
 * 只读报告数据；埋点失败不影响回答（AC-21 不断供）。验收追溯见
 * docs/m2/be-06-followup-drilldown.md。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, SEED_MODEL, ensureSeeded } from '@/lib/db/seed'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import {
  REPORT_TYPE_NOTE,
  REPORT_TYPE_SCOPE,
  SURFACE_ROLE,
} from '@/lib/reports/comparison'
import {
  buildFollowupAnswer,
  deriveFollowupId,
  resolveFollowupRoute,
  type FollowupAnswer,
  type StaleReportInfo,
} from '@/lib/reports/followup'
import {
  getFollowupSession,
  setFollowupSession,
  type FollowupSessionState,
} from '@/lib/reports/followup-context'
import { resolveDeviceAccess } from '@/lib/reports/device-access'
import { buildFollowupEvents } from '@/lib/tracking/report-followup-events'
import {
  FOLLOWUP_ACTION_NONE,
  FOLLOWUP_ACTION_PENDING,
  FOLLOWUP_ACTION_TAKEN,
  FOLLOWUP_ACTION_TYPES,
  type FollowupActionValue,
} from '@/lib/tracking/followup-action'
import { backfillFollowupAction, persistTrackingEvents } from '@/lib/tracking/store'
import { resolveTrackingIdentity } from '@/lib/tracking/identity'
import type { CommonProps } from '@/lib/tracking/events'
import { APP_VERSION } from '@/lib/version'
import { parseSpo2Samples, toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'
import { resolveNow } from '@/lib/ui/clock'

const Body = z
  .object({
    /** 追问内容；仅回填动作时可省略 */
    question: z.string().min(1).max(300).optional(),
    sessionId: z.string().min(1).max(120).default('s-local'),
    userId: z.string().min(1).max(120).optional(),
    cohort: z.enum(['PB-1', 'PB-2', 'PB-3']).optional(),
    device: z.string().min(1).max(64).optional(),
    /** 被追问报告的落点；缺省沿用会话锚点，再缺省按周报 */
    anchorReport: z.enum(['morning', 'weekly']).optional(),
    /** 用户点选的报告夜晚（可省略，缺省最近一夜） */
    night: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** 用户点选的指标锚点（可省略，由问题与会话上下文推断） */
    metric: z.enum(['usage', 'ahi', 'leak']).optional(),
    /** 同一轮追问的幂等键（客户端生成）；缺省按会话 + 问题派生 */
    followupId: z.string().min(1).max(120).optional(),
    /** 后续动作：用于回填上一轮/本轮的 followup_action */
    action: z.enum(FOLLOWUP_ACTION_TYPES).optional(),
  })
  .refine((v) => v.question !== undefined || v.action !== undefined, {
    message: '至少需要 question 或 action 之一',
  })

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
    const { db } = await dbPromise
    await ensureSeeded(db)
  }
  return dbPromise
}

function toSegment(r: Record<string, unknown>): TelemetrySegment {
  return {
    deviceSn: String(r.device_sn),
    model: String(r.model),
    firmware: String(r.firmware),
    nightDate: String(r.night_date),
    segmentNo: Number(r.segment_no),
    startTs: new Date(String(r.start_ts)),
    endTs: new Date(String(r.end_ts)),
    usageMinutes: toMaybeNumber(r.usage_minutes),
    eventIndex: toMaybeNumber(r.event_index),
    leakMedian: toMaybeNumber(r.leak_median),
    leakP95: toMaybeNumber(r.leak_p95),
    pressureAvg: toMaybeNumber(r.pressure_avg),
    pressureP95: toMaybeNumber(r.pressure_p95),
    mode: String(r.mode) as TelemetrySegment['mode'],
    alarmCodes: (r.alarm_codes ?? []) as string[],
    spo2Avg: toMaybeNumber(r.spo2_avg),
    spo2Min: toMaybeNumber(r.spo2_min),
    spo2Samples: parseSpo2Samples(r.spo2_samples),
    hrAvg: toMaybeNumber(r.hr_avg),
    position: r.position as TelemetrySegment['position'],
    dataCompleteness: Number(r.data_completeness),
    clockDriftSeconds: Number(r.clock_drift_seconds),
    sourceChannel: String(r.source_channel) as TelemetrySegment['sourceChannel'],
    ingestedAt: new Date(String(r.ingested_at)),
    isNap: Boolean(r.is_nap),
  }
}

/** 本地日期（YYYY-MM-DD），与治疗夜口径一致，避免 UTC 偏移 */
function localDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function staleInfoOf(
  requestedNight: string | null,
  latestNight: string | null,
  now: Date,
): StaleReportInfo | null {
  if (!requestedNight || !latestNight) return null
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - 30)
  const cutoffDate = localDate(cutoff)
  if (requestedNight >= cutoffDate) return null
  return {
    requestedNight,
    latestNight,
    note: `你选的是 ${requestedNight} 的报告，已超过 30 天；我按最新的 ${latestNight} 报告重新读取，下面引用的是最新数据。`,
  }
}

interface FollowupPayload {
  empty: boolean
  followupId: string
  duplicate: boolean
  reportType: 'weekly'
  reportTypeScope: typeof REPORT_TYPE_SCOPE
  surfaceRole: typeof SURFACE_ROLE
  reportTypeNote: string
  /** 本次追问的位置语义：用户主动追问，不是报告类型 */
  surface: 'user_ask'
  anchorReport: 'morning' | 'weekly'
  anchor: FollowupAnswer['anchor'] | null
  answer: {
    text: string
    tier: FollowupAnswer['tier']
    ruleIds: string[]
    disclaimers: FollowupAnswer['disclaimers']
    exits: string[]
    requiresHandoff: boolean
    shortCircuited: boolean
    postCheckPassed: boolean
  } | null
  evidence: FollowupAnswer['evidence'] | null
  population: FollowupAnswer['population']
  comparison: FollowupAnswer['comparison'] | null
  outOfReport: FollowupAnswer['outOfReport']
  candidates: string[]
  stale: StaleReportInfo | null
  tracking: {
    event: 'rpt_insight_followup' | null
    written: number
    skipped: number
    failed: number
    backfilled: number
    followupAction: FollowupActionValue | null
  }
  isPlaceholder: true
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data
  const { db } = await getDb()

  // BE-06：设备归属校验（未登记 404；与显式 user 不符 403）
  const access = await resolveDeviceAccess(db, {
    deviceSn: b.device ?? null,
    userId: b.userId ?? null,
    defaultDeviceSn: SEED_DEVICE_SN,
  })
  if (!access.ok) {
    return NextResponse.json(
      { error: '设备归属校验未通过', reason: access.reason, detail: access.detail },
      { status: access.status },
    )
  }
  const deviceSn = access.deviceSn

  const session = getFollowupSession(b.sessionId)
  const anchorReport = b.anchorReport ?? session.anchor?.reportType ?? 'weekly'
  const question = b.question?.trim() ?? ''
  const route = question
    ? resolveFollowupRoute({
        question,
        anchor: { metric: b.metric ?? null, nightDate: b.night ?? null, kbId: null },
        lastAnchor: session.anchor,
      })
    : null

  const followupId =
    b.followupId ??
    (route
      ? deriveFollowupId({
          sessionId: b.sessionId,
          anchorReport,
          kind: route.kind,
          metric: route.metric,
          question,
        })
      : session.lastRound?.followupId)

  if (!followupId) {
    return NextResponse.json(
      { error: '缺少 followupId 或可回填的追问轮次', reason: 'followup_round_required' },
      { status: 400 },
    )
  }

  // 取数：最近 14 个治疗夜（与周报/对比基线同源）
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${deviceSn} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))]
    .sort((a, b2) => b2.localeCompare(a))
    .slice(0, DEFAULT_WINDOW_NIGHTS)
  const nights = dates.map((d) => computeNightMetrics(d, segments))
  const latestNight = dates[0] ?? null
  const lastUpdateMs = segments.map((s) => s.ingestedAt.getTime()).sort((a, b2) => b2 - a)[0]
  const lastUpdate = lastUpdateMs ? new Date(lastUpdateMs).toISOString() : null
  const now = resolveNow()
  const stale = staleInfoOf(b.night ?? null, latestNight, now)

  // 会话内上下文：新的一轮开始时，上一轮未观测到动作 → 明确回填 no_action
  let backfilled = 0
  if (session.lastRound && session.lastRound.followupId !== followupId && session.lastRound.action === FOLLOWUP_ACTION_PENDING) {
    try {
      const prev = await backfillFollowupAction(db, {
        userId: access.userId,
        sessionId: b.sessionId,
        followupId: session.lastRound.followupId,
        action: FOLLOWUP_ACTION_NONE,
      })
      backfilled += prev.updated
    } catch {
      // 回填失败不改回答（AC-21 不断供），下一轮仍可再试
    }
  }

  const answer = question
    ? buildFollowupAnswer({
        question,
        anchorReport,
        nights,
        targetNight: b.night ?? latestNight,
        ruleVersion: defaultRegistry.ruleVersion,
        anchor: { metric: b.metric ?? null, nightDate: b.night ?? null, kbId: null },
        lastAnchor: session.anchor,
        unresolvedBefore: session.unresolvedRounds,
        // D-9 未确认：不注入人群快照，人群对照恒按来源不可标注降级
        population: null,
        deviceModel: segments[0]?.model ?? SEED_MODEL,
        deviceSn,
        lastUpdate,
        cohort: b.cohort,
        stale,
        at: now,
      })
    : null

  // 追问埋点：followup_id 幂等；followup_action 先写 unknown，观测到动作后回填 action_taken
  let written = 0
  let skipped = 0
  let failed = 0
  let eventPersisted = false
  if (answer !== null) {
    const identity = await resolveTrackingIdentity(db, {
      userId: b.userId ?? access.userId,
      cohort: b.cohort,
      sessionId: b.sessionId,
      deviceSn,
    })
    if (identity !== null) {
      const common: CommonProps = {
        user_id: identity.userId,
        cohort: identity.cohort,
        session_id: identity.sessionId,
        app_version: APP_VERSION,
        os: 'web',
        device_model: segments[0]?.model ?? SEED_MODEL,
        ts_client: Date.now(),
        ts_server: Date.now(),
      }
      try {
        const res = await persistTrackingEvents(
          db,
          buildFollowupEvents({
            common,
            followupId,
            answer,
            ruleVersion: defaultRegistry.ruleVersion,
            followupAction: FOLLOWUP_ACTION_PENDING,
            quality: null,
          }),
        )
        written = res.written
        skipped = res.skipped
        failed = res.failed
        eventPersisted = res.failed === 0
      } catch {
        // 埋点失败不影响回答（AC-21）
      }
    }
  }

  // 后续动作：显式回填 action_taken（同一 followup_id 的事件从 unknown 更新）
  let followupAction: FollowupActionValue | null =
    answer !== null
      ? session.lastRound?.followupId === followupId
        ? session.lastRound.action
        : FOLLOWUP_ACTION_PENDING
      : null
  if (b.action) {
    try {
      const res = await backfillFollowupAction(db, {
        userId: b.userId ?? access.userId,
        sessionId: b.sessionId,
        followupId,
        action: FOLLOWUP_ACTION_TAKEN,
        actionType: b.action,
      })
      backfilled += res.updated
      followupAction = FOLLOWUP_ACTION_TAKEN
    } catch {
      // 回填失败仍返回动作类型；后续请求可重试
      followupAction = FOLLOWUP_ACTION_TAKEN
    }
  }

  // 会话写回：锚点、上一轮、连续未解决轮数；动作只更新轮次状态，不清空锚点
  const nextState: FollowupSessionState = answer
    ? {
        anchor: answer.anchor,
        lastRound: { followupId, kind: answer.kind, action: followupAction ?? FOLLOWUP_ACTION_PENDING },
        unresolvedRounds: answer.unresolvedRounds,
      }
    : {
        anchor: session.anchor,
        lastRound: session.lastRound
          ? { ...session.lastRound, action: followupAction ?? session.lastRound.action }
          : { followupId, kind: 'unrouted', action: followupAction ?? FOLLOWUP_ACTION_PENDING },
        unresolvedRounds: session.unresolvedRounds,
      }
  setFollowupSession(b.sessionId, nextState)

  const payload: FollowupPayload = {
    empty: nights.length === 0,
    followupId,
    duplicate: eventPersisted && written === 0 && skipped > 0,
    reportType: 'weekly',
    reportTypeScope: REPORT_TYPE_SCOPE,
    surfaceRole: SURFACE_ROLE,
    reportTypeNote: REPORT_TYPE_NOTE,
    surface: 'user_ask',
    anchorReport,
    anchor: answer?.anchor ?? null,
    answer: answer
      ? {
          text: answer.text,
          tier: answer.tier,
          ruleIds: answer.ruleIds,
          disclaimers: answer.disclaimers,
          exits: answer.exits,
          requiresHandoff: answer.requiresHandoff,
          shortCircuited: answer.shortCircuited,
          postCheckPassed: answer.postCheckPassed,
        }
      : null,
    evidence: answer?.evidence ?? null,
    population: answer?.population ?? null,
    comparison: answer?.kind === 'population' ? answer.comparison : null,
    outOfReport: answer?.outOfReport ?? null,
    candidates: answer?.candidates ?? [],
    stale: answer?.stale ?? stale,
    tracking: {
      event: answer !== null ? 'rpt_insight_followup' : null,
      written,
      skipped,
      failed,
      backfilled,
      followupAction,
    },
    isPlaceholder: true,
  }

  return NextResponse.json(payload)
}
