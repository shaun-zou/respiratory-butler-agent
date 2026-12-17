/**
 * 流失预警扫描（BB-5 / FR-CHR-08 / AC-30）。
 *
 * GET 只读：按数据判定流失信号，返回那 1 条低打扰关切与三个卡点选项；
 * POST 生成/复用人工随访服务单草稿（pending_confirm，用户确认后才提交，AC-29）。
 * 同一议题已有未关闭服务单时不再重复触达，只做服务单内部流转。
 * `?demo=lapse` 仅演示/非生产环境注入「连续 3 晚未使用」，走同一 BB-5 识别与关切；
 * 演示是可重复预览：每次都返回关切卡片，随访草稿固定落在 `DEMO_LAPSE_SESSION_ID`
 * 并复用同一张单，不写真实会话、不产生新的真实触达记录。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { eq, sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { devices } from '@/lib/db/schema'
import { computeNightMetrics, type NightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'
import {
  LAPSE_CARE_OPTIONS,
  LAPSE_CARE_TEXT,
  LAPSE_TICKET_TOPIC,
  detectLapseSignal,
  lapseScanSkipReason,
  lapseTicketMeta,
  type LapseScanSkipReason,
} from '@/lib/scenarios/bb5-lapse'
import { buildHandoffContext } from '@/lib/handoff/context'
import { chatHandoffView } from '@/lib/handoff/chat-handoff'
import { createDraft, listTickets, type StoredHandoff } from '@/lib/handoff/store'
import { isTerminal, type TicketStatus } from '@/lib/handoff/ticket'
import { applyDemoLapse, DEMO_LAPSE_SESSION_ID, demoLapseEnabled } from '@/lib/setup/demo-lapse'

const Body = z.object({
  sessionId: z.string().default('s-local'),
  userId: z.string().default('u-local'),
  cohort: z.enum(['PB-1', 'PB-2', 'PB-3']).default('PB-2'),
  /** 演示开关：仅非生产生效 */
  demo: z.boolean().optional(),
})

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
    const { db } = await dbPromise
    const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    if ((rows.rows[0] as { n: number }).n === 0) {
      await seedDatabase(db)
    }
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
    hrAvg: toMaybeNumber(r.hr_avg),
    position: r.position as TelemetrySegment['position'],
    dataCompleteness: Number(r.data_completeness),
    clockDriftSeconds: Number(r.clock_drift_seconds),
    sourceChannel: String(r.source_channel) as TelemetrySegment['sourceChannel'],
    ingestedAt: new Date(String(r.ingested_at)),
    isNap: Boolean(r.is_nap),
  }
}

async function loadNights(): Promise<{ nights: NightMetrics[]; device: { model: string; firmware: string } | null }> {
  const { db } = await getDb()
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))].sort((a, b) => b.localeCompare(a)).slice(0, 7)
  const nights = dates.map((d) => computeNightMetrics(d, segments))
  return {
    nights,
    device: segments[0] ? { model: segments[0].model, firmware: segments[0].firmware } : null,
  }
}

async function activeLapseTicket(sessionId: string): Promise<StoredHandoff | null> {
  const { db } = await getDb()
  const rows = await listTickets(db, sessionId)
  return rows.find((r) => r.topic === LAPSE_TICKET_TOPIC && !isTerminal(r.status as TicketStatus)) ?? null
}

/** 是否已绑定设备：无设备用户不进入流失扫描（PB-3 / EX-01） */
async function hasBoundDevice(): Promise<boolean> {
  const { db } = await getDb()
  const rows = await db
    .select({ id: devices.id })
    .from(devices)
    .where(eq(devices.deviceSn, SEED_DEVICE_SN))
    .limit(1)
  return rows.length > 0
}

async function scanGate(cohort: string): Promise<LapseScanSkipReason | null> {
  // PB-3 明确无设备：不查库也不取数
  const byCohort = lapseScanSkipReason({ cohort })
  if (byCohort) return byCohort
  return lapseScanSkipReason({ cohort, deviceBound: await hasBoundDevice() })
}

/** 演示开关：显式参数或 POST body；生产环境一律忽略 */
function demoRequested(req: Request, bodyFlag?: boolean): boolean {
  if (!demoLapseEnabled(process.env)) return false
  return bodyFlag === true || new URL(req.url).searchParams.get('demo') === 'lapse'
}

/** 跳过时的统一返回：不生成关切、不创建服务单，便于调用方区分「无设备」与「无信号」 */
function skipPayload(reason: LapseScanSkipReason) {
  return {
    signal: null,
    detail: null,
    suppressed: false,
    skipped: true,
    skipReason: reason,
    care: null,
    ticket: null,
    ruleVersion: defaultRegistry.ruleVersion,
    isPlaceholder: true,
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const cohort = searchParams.get('cohort') ?? 'PB-2'
  const skipReason = await scanGate(cohort)
  if (skipReason) return NextResponse.json(skipPayload(skipReason))

  const demo = demoRequested(req)
  // 演示预览固定用独立 demo 会话：重复访问都复用同一张随访草稿，不碰真实会话
  const sessionId = demo ? DEMO_LAPSE_SESSION_ID : (searchParams.get('sessionId') ?? 's-local')
  const { nights } = await loadNights()
  const detected = detectLapseSignal({ nights: demo ? applyDemoLapse(nights) : nights, text: '' })
  const existing = await activeLapseTicket(sessionId)

  return NextResponse.json({
    signal: detected?.signal ?? null,
    detail: detected?.detail ?? null,
    // 演示预览可重复看：已有草稿也照常出卡片；真实链路仍只在首轮发那 1 条关切
    suppressed: demo ? false : existing !== null,
    demo,
    skipped: false,
    skipReason: null,
    care:
      detected && (demo || existing === null)
        ? { text: LAPSE_CARE_TEXT, options: [...LAPSE_CARE_OPTIONS] }
        : null,
    ticket: existing
      ? { id: existing.id, status: existing.status, topic: existing.topic, priority: existing.priority }
      : null,
    ruleVersion: defaultRegistry.ruleVersion,
    isPlaceholder: true,
  })
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  const b = parsed.data

  const skipReason = await scanGate(b.cohort)
  if (skipReason) return NextResponse.json({ ...skipPayload(skipReason), created: false })

  const { nights, device } = await loadNights()
  const demo = demoRequested(req, b.demo)
  // 演示草稿只落固定 demo 会话，不写真实会话、不产生真实触达记录
  const sessionId = demo ? DEMO_LAPSE_SESSION_ID : b.sessionId
  const effectiveNights = demo ? applyDemoLapse(nights) : nights
  const detected = detectLapseSignal({ nights: effectiveNights, text: '' })
  if (!detected) {
    return NextResponse.json({ signal: null, created: false, suppressed: false, care: null, ticket: null, demo })
  }

  const existing = await activeLapseTicket(sessionId)
  if (existing) {
    // 已有 demo/真实随访单：复用，不重复建单
    return NextResponse.json({
      signal: detected.signal,
      created: false,
      suppressed: true,
      demo,
      care: demo ? { text: LAPSE_CARE_TEXT, options: [...LAPSE_CARE_OPTIONS] } : null,
      ticket: { id: existing.id, status: existing.status, topic: existing.topic, priority: existing.priority },
    })
  }

  const meta = lapseTicketMeta({ careSent: true, outreachBlocked: false })
  const context = buildHandoffContext({
    sessionId,
    trigger: meta.trigger,
    topic: meta.topic,
    messages: [],
    nights: effectiveNights.map((n) => ({
      nightDate: n.nightDate,
      usageMinutes: n.usageMinutes,
      ahi: n.ahi,
      leakP95: n.leakP95,
      quality: n.quality,
    })),
    device,
    tier: 'LB-2',
    hitRuleIds: ['AR-07'],
    disclaimerIds: ['SA-1', 'SA-3'],
    aiActions: meta.aiActions,
    userRejections: [],
    emotionalFlag: false,
    plan: null,
    lapse: {
      signal: detected.signal,
      blockerGuess: null,
      adherenceCurve: effectiveNights.map((n) => ({
        nightDate: n.nightDate,
        usageMinutes: n.usageMinutes,
        adherenceOk: n.adherenceOk,
      })),
      interventions: [],
      careSent: true,
      outreachBlocked: false,
    },
  })

  const { db } = await getDb()
  const { ticket, merged } = await createDraft(db, {
    sessionId,
    topic: meta.topic,
    trigger: meta.trigger,
    priority: meta.priority,
    context,
    userExpectation: meta.userExpectation,
    recommendedAction: meta.recommendedAction,
  })

  const view = chatHandoffView({ ticket, merged, notice: '' })
  return NextResponse.json({
    signal: detected.signal,
    created: !merged,
    suppressed: false,
    demo,
    care: { text: LAPSE_CARE_TEXT, options: [...LAPSE_CARE_OPTIONS] },
    ticket: view,
  })
}
