/**
 * 复诊材料预览与导出（PG-15 / FR-CHR-04 / FR-RPT-09 / AC-31）。
 *
 * GET  预览：字段逐项可见，默认只勾选非敏感字段；
 * GET  ?format=html：打印版（浏览器打印为 PDF），须先确认复诊日且至少勾选 1 项；
 * POST 导出：selectedFields 只导出勾选字段；无明确复诊日时必须先确认；
 *       导出失败（simulateFailure）生成客服工单草稿并给出截图/原文复制两条替代路径。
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
import { buildVisitPack, exportVisitPackJson } from '@/lib/scenarios/visit-pack'
import { recordExportFailure } from '@/lib/reports/visit-export'
import { type CopyCohort } from '@/lib/copy/visit-copy'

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

async function loadNights(): Promise<{
  nights: NightMetrics[]
  device: { model: string; firmware: string } | null
  lastUpdate: string | null
}> {
  const { db } = await getDb()
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))].sort((a, b) => a.localeCompare(b)).slice(-30)
  const latestIngest = segments.reduce<Date | null>(
    (latest, s) => (latest === null || s.ingestedAt.getTime() > latest.getTime() ? s.ingestedAt : latest),
    null,
  )
  return {
    nights: dates.map((d) => computeNightMetrics(d, segments)),
    device: segments[0] ? { model: segments[0].model, firmware: segments[0].firmware } : null,
    // 页脚「最近上报」：取全部片段的最后上报时间，缺失时明确写「未提供」
    lastUpdate: latestIngest ? latestIngest.toISOString().slice(0, 16).replace('T', ' ') : null,
  }
}

/**
 * cohort 来源：显式参数 > 演示 cookie（none = 未就诊 / has = 已治疗）> 未知中性。
 * 未知按「就诊」处理，避免对未就诊用户误用「复诊」。
 */
function requestCohort(req: Request, explicit?: string | null): CopyCohort {
  if (explicit === 'PB-1' || explicit === 'PB-2' || explicit === 'PB-3') return explicit
  const cookie = req.headers.get('cookie') ?? ''
  if (/(?:^|;\s*)rb_cohort=none(?:;|$)/.test(cookie)) return 'PB-3'
  if (/(?:^|;\s*)rb_cohort=has(?:;|$)/.test(cookie)) return 'PB-2'
  return 'unknown'
}

const PostBody = z.object({
  sessionId: z.string().default('s-local'),
  userId: z.string().default('u-local'),
  cohort: z.enum(['PB-1', 'PB-2', 'PB-3']).optional(),
  format: z.enum(['json', 'html']).default('json'),
  fields: z.array(z.string()).default([]),
  revisitDate: z.string().nullable().optional(),
  revisitConfirmed: z.boolean().optional(),
  questions: z.array(z.string()).optional(),
  subjective: z
    .object({
      weight: z.string().nullable().optional(),
      alcohol: z.string().nullable().optional(),
      mood: z.string().nullable().optional(),
    })
    .optional(),
  simulateFailure: z.boolean().optional(),
  reason: z.string().optional(),
})

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const { nights, device, lastUpdate } = await loadNights()
  const cohort = requestCohort(req, searchParams.get('cohort'))
  const fieldsParam = searchParams.get('fields')
  const selectedFields = fieldsParam === null ? undefined : fieldsParam.split(',').filter((s) => s.length > 0)
  const questionsParam = searchParams.get('questions')

  const pack = buildVisitPack({
    userId: searchParams.get('userId') ?? 'u-local',
    nights,
    device,
    cohort,
    generatedAt: new Date(),
    ruleVersion: defaultRegistry.ruleVersion,
    lastUpdate,
    selectedFields,
    includeSubjective: searchParams.get('subjective') === '1',
    subjective: {
      weight: searchParams.get('weight'),
      alcohol: searchParams.get('alcohol'),
      mood: searchParams.get('mood'),
    },
    revisitDate: searchParams.get('revisit'),
    revisitConfirmed: searchParams.get('confirm') === '1',
    questions: questionsParam ? questionsParam.split('|') : undefined,
  })

  const selectedCount = pack.sections.flatMap((s) => s.rows).filter((r) => r.selected).length

  if (searchParams.get('format') === 'html') {
    if (!pack.revisit.canPush) {
      return NextResponse.json(
        { error: pack.title === '就诊材料' ? '请先确认就诊日期' : '请先确认复诊日', revisit: pack.revisit },
        { status: 409 },
      )
    }
    if (selectedCount === 0) {
      return NextResponse.json({ error: '请至少勾选 1 个字段' }, { status: 400 })
    }
    return new NextResponse(pack.html, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }

  const { html, ...preview } = pack
  return NextResponse.json({
    pack: preview,
    selectedCount,
    canExport: pack.revisit.canPush && selectedCount > 0,
    isPlaceholder: true,
  })
}

export async function POST(req: Request) {
  const parsed = PostBody.safeParse(await req.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  const b = parsed.data

  const { nights, device, lastUpdate } = await loadNights()
  const cohort = requestCohort(req, b.cohort ?? null)
  const pack = buildVisitPack({
    userId: b.userId,
    nights,
    device,
    cohort,
    generatedAt: new Date(),
    ruleVersion: defaultRegistry.ruleVersion,
    lastUpdate,
    // 显式传入勾选结果：未勾选的字段仍可见，但不进入导出
    selectedFields: b.fields,
    includeSubjective: true,
    subjective: b.subjective,
    revisitDate: b.revisitDate ?? null,
    revisitConfirmed: b.revisitConfirmed,
    questions: b.questions,
  })

  if (!pack.revisit.canPush) {
    return NextResponse.json(
      { ok: false, needConfirm: true, estimatedDate: pack.revisit.date, revisit: pack.revisit },
      { status: 409 },
    )
  }
  if (b.fields.length === 0) {
    return NextResponse.json({ ok: false, error: '请至少勾选 1 个字段' }, { status: 400 })
  }

  if (b.simulateFailure === true) {
    const { db } = await getDb()
    const failure = await recordExportFailure(db, { sessionId: b.sessionId, reason: b.reason, cohort })
    return NextResponse.json({
      ok: false,
      fallback: failure.fallback,
      notice: failure.notice,
      ticket: {
        id: failure.ticket.id,
        status: failure.ticket.status,
        topic: failure.ticket.topic,
        priority: failure.ticket.priority,
      },
    })
  }

  return NextResponse.json({
    ok: true,
    format: b.format,
    content: b.format === 'html' ? pack.html : exportVisitPackJson(pack),
  })
}
