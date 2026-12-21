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
  type FollowupCandidate,
  type StaleReportInfo,
} from '@/lib/reports/followup'
import { getFollowupSession, setFollowupSession } from '@/lib/reports/followup-context'
import { resolveDeviceAccess } from '@/lib/reports/device-access'
import { buildFollowupEvents } from '@/lib/tracking/report-followup-events'
import {
  FOLLOWUP_ACTION_NONE,
  FOLLOWUP_ACTION_PENDING,
  FOLLOWUP_ACTION_TAKEN,
  FOLLOWUP_ACTION_TYPES,
  type FollowupActionValue,
} from '@/lib/tracking/followup-action'
import { backfillFollowupAction, followupEventExists, persistTrackingEvents } from '@/lib/tracking/store'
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
  candidates: FollowupCandidate[]
  /** 连续未解决轮数：同轮重放不变（BE-06 复核 P1-1），供 FE-06 判断是否展示候选卡 */
  unresolvedRounds: number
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
  const question = b.question?.trim() ?? ''
  const hasQuestion = question.length > 0
  const hasAction = b.action !== undefined

  // P2-7：空白 question 先 trim 再校验，不能落到 200 + answer=null
  if (!hasQuestion && !hasAction) {
    return NextResponse.json(
      { error: '缺少追问内容', reason: 'invalid_question', detail: 'question 不能为空白。' },
      { status: 400 },
    )
  }
  // P2-2：action 必须绑定已存在的追问轮次，不与新问题混合，避免把新轮回填成 action_taken
  if (hasAction && hasQuestion) {
    return NextResponse.json(
      {
        error: '动作回填不能同时提交新问题',
        reason: 'action_with_question_unsupported',
        detail: '回填动作请只传 followupId + action；新问题请单独发起追问。',
      },
      { status: 400 },
    )
  }
  if (hasAction && !b.followupId) {
    return NextResponse.json(
      {
        error: '动作回填缺少 followupId',
        reason: 'action_requires_followup_id',
        detail: 'action 必须绑定已落库的追问轮次，请传上一轮响应的 followupId。',
      },
      { status: 400 },
    )
  }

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

  if (hasAction) {
    const followupId = b.followupId!.trim()
    const userId = b.userId ?? access.userId
    const exists = await followupEventExists(db, {
      userId,
      sessionId: b.sessionId,
      followupId,
    })
    if (!exists) {
      return NextResponse.json(
        {
          error: '追问轮次不存在',
          reason: 'followup_not_found',
          detail: 'followupId 未对应已落库的追问事件，不能回填动作。',
        },
        { status: 404 },
      )
    }

    let backfilled = 0
    try {
      const res = await backfillFollowupAction(db, {
        userId,
        sessionId: b.sessionId,
        followupId,
        action: FOLLOWUP_ACTION_TAKEN,
        actionType: b.action,
      })
      backfilled = res.updated
    } catch {
      // 回填失败仍返回动作类型；下一轮 / 重试可再次回填（AC-21 不断供）
    }

    if (session.lastRound?.followupId === followupId) {
      setFollowupSession(b.sessionId, {
        ...session,
        lastRound: { ...session.lastRound, action: FOLLOWUP_ACTION_TAKEN },
      })
    }

    const actionPayload: FollowupPayload = {
      empty: false,
      followupId,
      duplicate: false,
      reportType: 'weekly',
      reportTypeScope: REPORT_TYPE_SCOPE,
      surfaceRole: SURFACE_ROLE,
      reportTypeNote: REPORT_TYPE_NOTE,
      surface: 'user_ask',
      anchorReport,
      anchor: session.anchor,
      answer: null,
      evidence: null,
      population: null,
      comparison: null,
      outOfReport: null,
      candidates: [],
      unresolvedRounds: session.unresolvedRounds,
      stale: null,
      tracking: {
        event: null,
        written: 0,
        skipped: 0,
        failed: 0,
        backfilled,
        followupAction: FOLLOWUP_ACTION_TAKEN,
      },
      isPlaceholder: true,
    }
    return NextResponse.json(actionPayload)
  }

  const route = resolveFollowupRoute({
    question,
    anchor: { metric: b.metric ?? null, nightDate: b.night ?? null, kbId: null },
    lastAnchor: session.anchor,
  })

  const followupId =
    b.followupId ??
    deriveFollowupId({
      sessionId: b.sessionId,
      anchorReport,
      kind: route.kind,
      metric: route.metric,
      question,
    })

  // P1-1：同一 followupId 的重放沿用上一轮结束时的计数，不再累加；候选卡不因重放出现
  const isReplay = session.lastRound?.followupId === followupId
  const unresolvedBefore = session.unresolvedRounds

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
  if (
    !isReplay &&
    session.lastRound &&
    session.lastRound.followupId !== followupId &&
    session.lastRound.action === FOLLOWUP_ACTION_PENDING
  ) {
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

  const answer = buildFollowupAnswer({
    question,
    anchorReport,
    nights,
    targetNight: b.night ?? latestNight,
    ruleVersion: defaultRegistry.ruleVersion,
    anchor: { metric: b.metric ?? null, nightDate: b.night ?? null, kbId: null },
    lastAnchor: session.anchor,
    unresolvedBefore,
    frozenUnresolvedRounds: isReplay ? session.lastRound!.unresolvedRounds : undefined,
    // D-9 未确认：不注入人群快照，人群对照恒按来源不可标注降级
    population: null,
    deviceModel: segments[0]?.model ?? SEED_MODEL,
    deviceSn,
    lastUpdate,
    cohort: b.cohort,
    stale,
    at: now,
  })

  // 指标追问的 current 取窗口内最新可用夜，quality 取同一夜；
  // 人群 / 溯源 / 越界等没有单一夜等级，保持 null（不推测，也不写 0）
  const eventQuality =
    route.kind === 'metric'
      ? (nights.find((n) => n.nightDate === latestNight)?.quality ?? null)
      : null

  // 追问埋点：followup_id 幂等；followup_action 先写 unknown，观测到动作后回填 action_taken
  let written = 0
  let skipped = 0
  let failed = 0
  let eventPersisted = false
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
          quality: eventQuality,
        }),
      )
      written = res.written
      skipped = res.skipped
      failed = res.failed
      eventPersisted = res.failed === 0
    } catch {
      // 埋点失败不影响回答（仅埋点不断供；取数失败不在兜底范围，见 AC-21 文档口径）
    }
  }

  const followupAction: FollowupActionValue = isReplay
    ? session.lastRound!.action
    : FOLLOWUP_ACTION_PENDING

  // 会话写回：锚点、上一轮、连续未解决轮数；同轮重放不改写上下文
  if (!isReplay) {
    setFollowupSession(b.sessionId, {
      anchor: answer.anchor,
      lastRound: {
        followupId,
        kind: answer.kind,
        action: followupAction,
        unresolvedRounds: answer.unresolvedRounds,
      },
      unresolvedRounds: answer.unresolvedRounds,
    })
  }

  const payload: FollowupPayload = {
    empty: nights.length === 0,
    followupId,
    duplicate: isReplay || (eventPersisted && written === 0 && skipped > 0),
    reportType: 'weekly',
    reportTypeScope: REPORT_TYPE_SCOPE,
    surfaceRole: SURFACE_ROLE,
    reportTypeNote: REPORT_TYPE_NOTE,
    surface: 'user_ask',
    anchorReport,
    anchor: answer.anchor,
    answer: {
      text: answer.text,
      tier: answer.tier,
      ruleIds: answer.ruleIds,
      disclaimers: answer.disclaimers,
      exits: answer.exits,
      requiresHandoff: answer.requiresHandoff,
      shortCircuited: answer.shortCircuited,
      postCheckPassed: answer.postCheckPassed,
    },
    evidence: answer.evidence,
    population: answer.population,
    comparison: answer.kind === 'population' ? answer.comparison : null,
    outOfReport: answer.outOfReport,
    candidates: answer.candidates,
    unresolvedRounds: answer.unresolvedRounds,
    stale: answer.stale ?? stale,
    tracking: {
      event: 'rpt_insight_followup',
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
