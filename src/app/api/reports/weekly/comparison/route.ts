/**
 * 周报对比基线接口（BE-03，M2-2；FR-RPT-05 / M2 范围 S2）。
 *
 * GET ?surface=weekly|monthly|morning|user_ask&device=SIM-001&user=&cohort=&session=&followup_id=
 * - 只取最近 14 个治疗夜（与 M1 周报、个人基线同口径），指标由规则引擎计算，页面不重算；
 * - 自身历史对比默认开启，不足 14 晚的回退与标注沿用 M1，不改动；
 * - 人群对比只在 user_ask 下尝试；样本 <100 或来源不可标注时只给自身历史；
 * - 月报（FR-RPT-05 的近 30 天口径）本体未落地：`surface=monthly` 返回 400 +
 *   `reason=monthly_not_available`，绝不用 14 晚冒充 30 天月报（承接任务 FR-RPT-03）；
 * - 人群数据来源（D-9）未确认，本轮不内置任何人群样本：一律按「暂无可靠人群参照」降级；
 * - BE-06 收口：`device` 必须已登记且与显式 `user` 归属一致（403/404，不再允许任意序列号查询）；
 *   追问事件以 `followup_id` 幂等（重试/刷新只落一条），`followup_action` 显式 `unknown`；
 *   `user_ask` 响应回显 `followupId`，供后续动作按同一 id 回填；
 * - `reportType=weekly` 只表示数据所属报告本体，`surface` 只表示对比出现位置（见 reportTypeNote）。
 */

import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, SEED_MODEL, ensureSeeded } from '@/lib/db/seed'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import { parseComparisonSurface, buildWeeklyComparison, MONTHLY_NOT_AVAILABLE_REASON } from '@/lib/reports/comparison'
import { resolveDeviceAccess } from '@/lib/reports/device-access'
import { deriveFollowupId } from '@/lib/reports/followup'
import { buildComparisonEvents } from '@/lib/tracking/report-comparison-events'
import { persistTrackingEvents } from '@/lib/tracking/store'
import { resolveTrackingIdentity, UNSPECIFIED_SESSION_ID } from '@/lib/tracking/identity'
import type { CommonProps } from '@/lib/tracking/events'
import { APP_VERSION } from '@/lib/version'
import { parseSpo2Samples, toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'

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

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const surface = parseComparisonSurface(searchParams.get('surface'))
  if (surface === null) {
    return NextResponse.json({ error: '未知的对比位置' }, { status: 400 })
  }
  // FR-RPT-05 要求月报用近 30 天基线，本服务只实现周报 14 晚口径；
  // 月报本体（FR-RPT-03）未落地前明确报未实现，不用 14 晚冒充月报。
  if (surface === 'monthly') {
    return NextResponse.json(
      {
        error: '月报对比基线尚未实现',
        reason: MONTHLY_NOT_AVAILABLE_REASON,
        detail: '月报使用近 30 天口径，承接任务 FR-RPT-03；当前只提供周报近 14 天对比。',
      },
      { status: 400 },
    )
  }
  // 多设备家庭按设备隔离；缺省取种子设备（与周报接口一致）
  const requestedUser = searchParams.get('user') ?? searchParams.get('userId')

  const { db } = await getDb()
  // BE-06：设备必须是已登记设备，且与显式 user 的归属一致，禁止任意序列号查询他人报告
  const access = await resolveDeviceAccess(db, {
    deviceSn: searchParams.get('device'),
    userId: requestedUser,
    defaultDeviceSn: SEED_DEVICE_SN,
  })
  if (!access.ok) {
    return NextResponse.json(
      { error: '设备归属校验未通过', reason: access.reason, detail: access.detail },
      { status: access.status },
    )
  }
  const deviceSn = access.deviceSn

  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${deviceSn} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))]
    .sort((a, b) => b.localeCompare(a))
    .slice(0, DEFAULT_WINDOW_NIGHTS)
  const nights = dates.map((d) => computeNightMetrics(d, segments))

  const comparison = buildWeeklyComparison({
    nights,
    surface,
    // D-9（同龄人群样本来源）未确认：不注入任何人群快照，按来源不可标注降级
    population: null,
    ruleVersion: defaultRegistry.ruleVersion,
  })

  // BE-06：user_ask 的追问幂等键需回显给调用方，后续动作才能按同一 followup_id 回填
  const requestedSessionId = searchParams.get('session') ?? searchParams.get('sessionId')
  const requestedFollowupId = searchParams.get('followup_id') ?? searchParams.get('followupId')
  const userAskFollowupId =
    surface === 'user_ask'
      ? requestedFollowupId?.trim() ||
        deriveFollowupId({
          sessionId: requestedSessionId?.trim() || UNSPECIFIED_SESSION_ID,
          anchorReport: 'weekly',
          kind: 'population',
          metric: null,
          question: `comparison|${comparison.window.from}|${comparison.window.to}`,
        })
      : null

  // AC-19：只有用户主动追问人群对比才落报告后追问事件；埋点失败不影响返回（AC-21 不断供）
  try {
    const identity = await resolveTrackingIdentity(db, {
      // 归属校验已确认：未显式传 user 时用设备归属人，避免把埋点记到任意用户
      userId: requestedUser ?? access.userId,
      cohort: searchParams.get('cohort'),
      sessionId: searchParams.get('session') ?? searchParams.get('sessionId'),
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
      await persistTrackingEvents(
        db,
        buildComparisonEvents({
          common,
          payload: comparison,
          // BE-06：追问事件以 followup_id 幂等；调用方可显式传，缺省按会话 + 窗口派生
          followupId: userAskFollowupId ?? undefined,
        }),
      )
    }
  } catch {
    // 埋点失败不阻塞对比结果
  }

  return NextResponse.json({ empty: nights.length === 0, comparison, followupId: userAskFollowupId })
}
