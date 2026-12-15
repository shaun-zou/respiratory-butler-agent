/**
 * 流失预警扫描（BB-5 / FR-CHR-08 / AC-30）。
 *
 * GET 只读：按数据判定流失信号，返回那 1 条低打扰关切与三个卡点选项；
 * POST 生成/复用人工随访工单草稿（pending_confirm，用户确认后才提交，AC-29）。
 * 同一议题已有未关闭工单时不再重复触达，只做工单内部流转。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { computeNightMetrics, type NightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'
import {
  LAPSE_CARE_OPTIONS,
  LAPSE_CARE_TEXT,
  LAPSE_TICKET_TOPIC,
  detectLapseSignal,
  lapseTicketMeta,
} from '@/lib/scenarios/bb5-lapse'
import { buildHandoffContext } from '@/lib/handoff/context'
import { chatHandoffView } from '@/lib/handoff/chat-handoff'
import { createDraft, listTickets, type StoredHandoff } from '@/lib/handoff/store'
import { isTerminal, type TicketStatus } from '@/lib/handoff/ticket'

const Body = z.object({
  sessionId: z.string().default('s-local'),
  userId: z.string().default('u-local'),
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

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const sessionId = searchParams.get('sessionId') ?? 's-local'
  const { nights } = await loadNights()
  const detected = detectLapseSignal({ nights, text: '' })
  const existing = await activeLapseTicket(sessionId)

  return NextResponse.json({
    signal: detected?.signal ?? null,
    detail: detected?.detail ?? null,
    suppressed: existing !== null,
    care:
      detected && existing === null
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

  const { nights, device } = await loadNights()
  const detected = detectLapseSignal({ nights, text: '' })
  if (!detected) {
    return NextResponse.json({ signal: null, created: false, suppressed: false, care: null, ticket: null })
  }

  const existing = await activeLapseTicket(b.sessionId)
  if (existing) {
    return NextResponse.json({
      signal: detected.signal,
      created: false,
      suppressed: true,
      care: null,
      ticket: { id: existing.id, status: existing.status, topic: existing.topic, priority: existing.priority },
    })
  }

  const meta = lapseTicketMeta({ careSent: true, outreachBlocked: false })
  const context = buildHandoffContext({
    sessionId: b.sessionId,
    trigger: meta.trigger,
    topic: meta.topic,
    messages: [],
    nights: nights.map((n) => ({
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
      adherenceCurve: nights.map((n) => ({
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
    sessionId: b.sessionId,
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
    care: { text: LAPSE_CARE_TEXT, options: [...LAPSE_CARE_OPTIONS] },
    ticket: view,
  })
}
