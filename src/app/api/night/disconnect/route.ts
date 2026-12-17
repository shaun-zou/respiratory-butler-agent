/**
 * PG-11 摘机与放弃承接接口（FR-PREP-13）。
 *
 * GET  昨夜事实与触发判定（摘机 ≥2 次或戴机 <1 小时）；
 * POST 提交原因归类，返回 1 条改进与不追责表述；连续 3 晚低使用转人工候选（草稿待确认，AC-29）。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { computeNightMetrics, type NightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import {
  buildDisconnectView,
  isDisconnectReason,
} from '@/lib/scenarios/prep13-disconnect'
import { buildHandoffContext } from '@/lib/handoff/context'
import { createDraft } from '@/lib/handoff/store'
import { LAPSE_TICKET_TOPIC } from '@/lib/scenarios/bb5-lapse'
import type { DisclaimerId } from '@/lib/types'
import { toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'

const Body = z.object({
  reason: z.string().min(1),
  sessionId: z.string().default('s-disconnect'),
  night: z.string().optional(),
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

async function loadNights(): Promise<NightMetrics[]> {
  const { db } = await getDb()
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))].sort((a, b) => a.localeCompare(b))
  return dates.map((d) => computeNightMetrics(d, segments))
}

/** 指定某一夜查看承接；连续晚数只统计该夜及之前，避免用未来数据判断过去 */
function selectNights(all: NightMetrics[], night: string | null): NightMetrics[] {
  const filtered = night ? all.filter((n) => n.nightDate <= night) : all
  const list = filtered.length > 0 ? filtered : all
  return list.slice(-7)
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const all = await loadNights()
  const selected = selectNights(all, searchParams.get('night'))
  const view = buildDisconnectView({ nights: selected, ruleVersion: defaultRegistry.ruleVersion })
  return NextResponse.json({
    empty: all.length === 0,
    nights: all.slice(-7).map((n) => n.nightDate),
    selectedNight: selected.length > 0 ? selected[selected.length - 1]!.nightDate : null,
    night: selected.length > 0 ? selected[selected.length - 1] : null,
    view,
  })
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const { reason, sessionId } = parsed.data
  if (!isDisconnectReason(reason)) {
    return NextResponse.json({ error: '未知的原因类型' }, { status: 400 })
  }

  const all = await loadNights()
  const nights = selectNights(all, parsed.data.night ?? null)
  const view = buildDisconnectView({ nights, reason, ruleVersion: defaultRegistry.ruleVersion })

  let handoff: { id: string; merged: boolean; notice: string } | null = null
  if (view.requiresHandoff) {
    try {
      const { db } = await getDb()
      const context = buildHandoffContext({
        sessionId,
        trigger: 'rule',
        topic: LAPSE_TICKET_TOPIC,
        messages: [],
        nights: nights.map((n) => ({
          nightDate: n.nightDate,
          usageMinutes: n.usageMinutes,
          ahi: n.ahi,
          leakP95: n.leakP95,
          quality: n.quality,
        })),
        device: null,
        tier: 'LB-1',
        hitRuleIds: view.ruleIds,
        disclaimerIds: view.disclaimers as DisclaimerId[],
        aiActions: [`摘机承接已给原因归类（${view.reasonLabel ?? '未选'}）与 1 条改进`],
        userRejections: [],
        emotionalFlag: false,
        plan: null,
      })
      const created = await createDraft(db, {
        sessionId,
        topic: LAPSE_TICKET_TOPIC,
        trigger: 'rule',
        priority: 'high',
        context,
        userExpectation: '连续多晚戴不久，希望有人帮忙看看',
        recommendedAction: '人工随访：先了解具体卡点，再与用户确认面罩或服务方案，不在对话内二次劝说',
      })
      handoff = {
        id: created.ticket.id,
        merged: created.merged,
        notice: created.merged
          ? `同一议题已合并到人工服务单 ${created.ticket.id}，确认后才会提交。`
          : `连续 ${view.consecutiveLowNights} 晚戴不久，已生成人工随访草稿 ${created.ticket.id}，确认后才会提交。`,
      }
    } catch {
      // 工单落库失败不影响承接内容返回
    }
  }

  return NextResponse.json({ night: nights[nights.length - 1] ?? null, view, handoff })
}
