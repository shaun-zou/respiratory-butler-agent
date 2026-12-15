import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { runChatTurn, type ChatData, type ChatSessionState } from '@/lib/agent/chat-turn'
import { getChatSession, setChatSession } from '@/lib/agent/session-store'
import type { DispositionTier } from '@/lib/types'
import { defaultTracker } from '@/lib/tracking/tracker'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { messages } from '@/lib/db/schema'
import { writeAudit } from '@/lib/guard/audit'
import { escalateTier } from '@/lib/guard/tier'
import { persistChatHandoff, chatHandoffView } from '@/lib/handoff/chat-handoff'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'

const Body = z.object({
  text: z.string().min(1),
  sessionId: z.string().default('s-local'),
  userId: z.string().default('u-local'),
  cohort: z.enum(['PB-1', 'PB-2', 'PB-3']).default('PB-2'),
  profile: z
    .object({
      ageGroup: z.enum(['minor', 'adult', 'elder']).nullable().optional(),
      guardianAuthorized: z.boolean().optional(),
      specialTags: z.array(z.string()).optional(),
    })
    .optional(),
  vars: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  sessionTier: z.enum(['LB-1', 'LB-2', 'LB-3', 'LB-4']).nullable().optional(),
  modelAvailable: z.boolean().optional(),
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

/**
 * 第 6 步取数：只读取模拟遥测，按治疗夜口径算指标。
 * 数据不可用返回 null，链路继续按「数据缺失」处理，不阻塞对话。
 */
async function loadChatData(): Promise<ChatData | null> {
  try {
    const { db } = await getDb()
    const rows = await db.execute(
      sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
    )
    const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
    if (segments.length === 0) return null

    const dates = [...new Set(segments.map((s) => s.nightDate))].sort((a, b) => b.localeCompare(a))
    const latest = dates[0]
    if (!latest) return null

    const metrics = computeNightMetrics(latest, segments)
    const nights = dates.slice(0, 7).map((d) => computeNightMetrics(d, segments))
    const lastUpdate = segments.map((s) => s.ingestedAt.getTime()).sort((a, b) => b - a)[0]
    const deviceModel = segments[0]?.model ?? null
    const deviceFirmware = segments[0]?.firmware ?? null

    return {
      nightDate: latest,
      metrics,
      nights,
      lastUpdate: lastUpdate ? new Date(lastUpdate).toISOString().slice(11, 16) : null,
      deviceModel,
      deviceFirmware,
      sampleNights: nights.filter((n) => n.quality === 'A' || n.quality === 'B').length,
    }
  } catch {
    return null
  }
}

// 会话级状态（档位只升不降、澄清轮次、连续未命中）统一放在 session-store，会话管理可清除。
function getSession(sessionId: string): ChatSessionState {
  return getChatSession(sessionId)
}

/** 第 13 步写回：消息、判定留痕；失败不影响作答（AC-21 不断供） */
async function persistTurn(
  body: { text: string; sessionId: string },
  out: { text: string; tier: DispositionTier | null; intent: string | null; confidence: number; ruleIds: string[]; disclaimers: string[]; audit: Parameters<typeof writeAudit>[1] | null },
): Promise<void> {
  try {
    const { db } = await getDb()
    await db.insert(messages).values({ sessionId: body.sessionId, role: 'user', content: body.text })
    const inserted = await db
      .insert(messages)
      .values({
        sessionId: body.sessionId,
        role: 'assistant',
        content: out.text,
        intentL1: out.intent,
        confidence: out.confidence,
        tier: out.tier,
        hitRules: out.ruleIds,
        disclaimers: out.disclaimers,
        validTurnIndex: 1,
      })
      .returning({ id: messages.id })

    const messageId = inserted[0]?.id
    if (out.audit && messageId !== undefined) {
      await writeAudit(db, { ...out.audit, messageId })
    }
  } catch {
    // 本机 PGlite 不可用时仍返回对话结果，留痕在下次可用时补写
  }
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data
  const started = Date.now()

  const data = await loadChatData()
  const session = getSession(b.sessionId)
  // 客户端回传的档位只能作为下限参考，服务端仍按「只升不降」合并
  const sessionWithTier: ChatSessionState = b.sessionTier
    ? { ...session, tier: escalateTier(session.tier, b.sessionTier) }
    : session
  const out = runChatTurn({
    text: b.text,
    sessionId: b.sessionId,
    profile: b.profile,
    vars: b.vars,
    session: sessionWithTier,
    modelAvailable: b.modelAvailable,
    data,
  })
  setChatSession(b.sessionId, out.session)

  const common = {
    user_id: b.userId,
    cohort: b.cohort,
    session_id: b.sessionId,
    app_version: '0.1.0',
    os: 'web',
    device_model: 'SIM-100',
    ts_client: started,
    ts_server: started,
    // Phase 1 本机自测：全部输出标为占位
    is_placeholder: true,
  }

  defaultTracker.track('chat_message_sent', common, { valid_turn_index: 1 })

  if (out.tier) {
    defaultTracker.track('chat_response_delivered', common, {
      tier: out.tier,
      first_token_ms: Date.now() - started,
      is_degraded: out.degraded !== null,
      has_disclaimer: out.disclaimers.length > 0,
      is_intercepted: !out.postCheckPassed,
      intercept_rule_ids: out.postCheckPassed ? [] : ['POSTCHECK'],
      fact_check_passed: out.postCheckPassed,
      hallucinated_fields: [],
    })
  }

  if (out.degraded) {
    defaultTracker.track('degrade_triggered', common, { ex_code: out.degraded })
  }

  await persistTurn(b, out)

  // 转人工：生成待确认草稿并随回答返回，确保用户可见、可追溯（AC-29）
  let handoff = null
  if (out.requiresHandoff) {
    try {
      const { db } = await getDb()
      const created = await persistChatHandoff(db, {
        out,
        sessionId: b.sessionId,
        text: b.text,
        data,
      })
      if (created) {
        handoff = chatHandoffView(created)
        if (!created.merged) {
          defaultTracker.track('svc_ticket_created', common, {
            category: created.ticket.topic,
            priority: created.ticket.priority,
            trigger: created.ticket.trigger,
          })
          defaultTracker.track('svc_handoff_started', common, { trigger: created.ticket.trigger })
        }
        defaultTracker.track('svc_context_persisted', common, { success: true, elapsed_ms: 0 })
      }
    } catch {
      // 工单落库失败不影响回答；页面可再次发起转人工
    }
  }

  return NextResponse.json({
    text: out.text,
    tier: out.tier,
    ruleIds: out.ruleIds,
    disclaimers: out.disclaimers,
    shortCircuited: out.shortCircuited,
    degraded: out.degraded,
    exits: out.exits,
    checklist: out.checklist,
    requiresHandoff: out.requiresHandoff,
    handoff,
    scenario: out.scenario,
    intent: out.intent,
    confidence: out.confidence,
    clarify: out.clarify,
    tools: out.tools,
    postCheckPassed: out.postCheckPassed,
    steps: out.steps,
    lapse: out.lapse,
    relax: out.relax,
    auditRecorded: out.audit !== null,
    kb: out.kb ?? [],
    evidenceNote: out.evidenceNote ?? null,
    ruleVersion: defaultRegistry.ruleVersion,
    isPlaceholder: true,
  })
}
