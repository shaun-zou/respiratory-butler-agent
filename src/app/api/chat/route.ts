import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { runChatTurn, type ChatData, type ChatSessionState } from '@/lib/agent/chat-turn'
import { getChatSession, setChatSession } from '@/lib/agent/session-store'
import type { DispositionTier } from '@/lib/types'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, ensureSeeded } from '@/lib/db/seed'
import { messages, sessions } from '@/lib/db/schema'
import { writeAudit } from '@/lib/guard/audit'
import { escalateTier } from '@/lib/guard/tier'
import { persistChatHandoff, chatHandoffView } from '@/lib/handoff/chat-handoff'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { parseSpo2Samples, toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'
import { encodeEvent, splitFirstChunk, STAGE_TEXT, STREAM_TIMEOUT_MS, type StreamEvent } from '@/lib/chat/stream'
import { buildChatTurnEvents, type EntrySource } from '@/lib/tracking/chat-events'
import { shouldLoadDeviceData } from '@/lib/chat/pb3'
import { persistTrackingEvents } from '@/lib/tracking/store'
import type { CommonProps } from '@/lib/tracking/events'
import { buildSpo2LinkEvents } from '@/lib/tracking/spo2-link-events'
import {
  applySpo2LinkRecord,
  loadSpo2LinkHistory,
  recordSpo2Link,
  shouldHandleChatSpo2Link,
} from '@/lib/reports/spo2-link-store'
import { resolveNow } from '@/lib/ui/clock'
import { APP_VERSION } from '@/lib/version'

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
  /** 幂等键：同一请求重复提交只产生一条回答（FR-CHAT-04） */
  requestId: z.string().min(1).max(120).optional(),
  entrySource: z.enum(['home', 'push', 'voice', 'report_page', 'handoff']).default('home'),
  /** 语义动作：出口「照这个做」不走意图分类，按上一条建议直接确认 */
  action: z
    .discriminatedUnion('type', [
      z.object({
        type: z.literal('apply_advice'),
        adviceId: z.string().min(1).max(120).nullable().optional(),
      }),
      // QC-5：点「机器/面罩」候选，返回二次分流引导，不把分类词当普通文本
      z.object({ type: z.literal('device_clarify') }),
      // 「就医」出口：固定 SA-6 + 120/转人工，不进澄清
      z.object({ type: z.literal('medical_advice') }),
    ])
    .optional(),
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

function toSegment(
  r: Record<string, unknown>,
  opts: { parseSpo2?: boolean } = {},
): TelemetrySegment {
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
    spo2Samples: opts.parseSpo2 === false ? undefined : parseSpo2Samples(r.spo2_samples),
    hrAvg: toMaybeNumber(r.hr_avg),
    position: r.position as TelemetrySegment['position'],
    dataCompleteness: Number(r.data_completeness),
    clockDriftSeconds: Number(r.clock_drift_seconds),
    sourceChannel: String(r.source_channel) as TelemetrySegment['sourceChannel'],
    ingestedAt: new Date(String(r.ingested_at)),
    isNap: Boolean(r.is_nap),
    // 落库 DQ：非最新夜不解析原始样本，仍按落库结论参与 DQ 与样本晚数（P1-2 / RE-02）
    persistedQuality: r.quality as TelemetrySegment['persistedQuality'],
    persistedQualityReasons: (r.quality_reasons ??
      []) as NonNullable<TelemetrySegment['persistedQualityReasons']>,
  }
}

/** 第 6 步取数：只读取模拟遥测，按治疗夜口径算指标；失败返回 null 不阻塞对话 */
async function loadChatData(): Promise<ChatData | null> {
  try {
    const { db } = await getDb()
    // P1-2（RE-02 收口）：只取近 7 夜日期，再按夜界裁剪段行；仅最新夜解析低氧原始样本
    const dateRows = await db.execute(
      sql`select distinct night_date from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false order by night_date desc limit 7`,
    )
    const dates = dateRows.rows.map((r) => String((r as { night_date: string }).night_date))
    const latest = dates[0]
    if (!latest) return null

    const minDate = dates[dates.length - 1] ?? latest
    const rows = await db.execute(
      sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false and night_date >= ${minDate}`,
    )
    const segments = rows.rows.map((r) => {
      const record = r as Record<string, unknown>
      return toSegment(record, { parseSpo2: String(record.night_date) === latest })
    })

    const metrics = computeNightMetrics(latest, segments)
    const nights = dates.map((d) => computeNightMetrics(d, segments))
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
      // BE-02：真实设备序列号，血氧联动去重键按设备隔离
      deviceSn: segments[0]?.deviceSn ?? SEED_DEVICE_SN,
      sampleNights: nights.filter((n) => n.quality === 'A' || n.quality === 'B').length,
      spo2LowMinutes: metrics.spo2LowMinutes,
    }
  } catch {
    return null
  }
}

function getSession(sessionId: string): ChatSessionState {
  return getChatSession(sessionId)
}

interface TurnPersistence {
  ok: boolean
  turnIndex: number | null
  messageId: number | null
  auditWritten: boolean
  duplicate: boolean
}

/**
 * 第 13 步写回：会话、消息、判定留痕。
 * 真实 valid_turn_index 由库内该会话的用户消息数决定；requestId 冲突即幂等命中。
 */
async function persistTurn(
  body: { text: string; sessionId: string; userId: string; requestId?: string },
  out: { text: string; tier: DispositionTier | null; intent: string | null; confidence: number; ruleIds: string[]; disclaimers: string[]; audit: Parameters<typeof writeAudit>[1] | null },
  firstTokenMs: number,
): Promise<TurnPersistence> {
  try {
    const { db } = await getDb()
    await db.insert(sessions).values({ id: body.sessionId, userId: body.userId }).onConflictDoNothing({ target: sessions.id })

    const countRows = await db.execute(
      sql`select count(*)::int as n from messages where session_id = ${body.sessionId} and role = 'user'`,
    )
    const turnIndex = Number((countRows.rows[0] as { n: number }).n) + 1

    await db
      .insert(messages)
      .values({
        sessionId: body.sessionId,
        role: 'user',
        content: body.text,
        clientRequestId: body.requestId ? `${body.requestId}:user` : null,
      })
      .onConflictDoNothing({ target: messages.clientRequestId })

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
        firstTokenMs,
        validTurnIndex: turnIndex,
        clientRequestId: body.requestId ?? null,
      })
      .onConflictDoNothing({ target: messages.clientRequestId })
      .returning({ id: messages.id })

    const messageId = inserted[0]?.id ?? null
    const duplicate = messageId === null
    let auditWritten = false
    if (!duplicate && out.audit && messageId !== null) {
      await writeAudit(db, { ...out.audit, messageId })
      auditWritten = true
    }
    return { ok: true, turnIndex, messageId, auditWritten, duplicate }
  } catch {
    // 本机 PGlite 不可用时仍返回对话结果（AC-21 不断供），由下一次可用时补写
    return { ok: false, turnIndex: null, messageId: null, auditWritten: false, duplicate: false }
  }
}

/** 幂等缓存：同 requestId 直接回放同一结果（进程内；DB 唯一键兜底） */
const idempotentResponses = new Map<string, Record<string, unknown>>()

function rememberResponse(key: string, payload: Record<string, unknown>): void {
  if (idempotentResponses.size >= 200) {
    const oldest = idempotentResponses.keys().next().value
    if (oldest) idempotentResponses.delete(oldest)
  }
  idempotentResponses.set(key, payload)
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data
  const started = Date.now()

  if (b.requestId) {
    const cached = idempotentResponses.get(b.requestId)
    if (cached) {
      return NextResponse.json({ ...cached, duplicate: true })
    }
  }

  // PB-3 无设备：不加载设备指标/事件，避免回答引用不存在的设备数据
  const needsDeviceData = shouldLoadDeviceData(b.cohort)
  let timedOut = false
  let data: ChatData | null = null
  if (needsDeviceData) {
    let timer: ReturnType<typeof setTimeout> | null = null
    const raced = await Promise.race([
      loadChatData(),
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), STREAM_TIMEOUT_MS)
      }),
    ])
    if (timer) clearTimeout(timer)
    if (raced === 'timeout') {
      timedOut = true
    } else {
      data = raced
    }
  }
  const session = getSession(b.sessionId)
  // 客户端回传的档位只能作为下限参考，服务端仍按「只升不降」合并
  const sessionWithTier: ChatSessionState = b.sessionTier
    ? { ...session, tier: escalateTier(session.tier, b.sessionTier) }
    : session
  // BE-02：时间口径与守卫一致；同一设备同一治疗夜 24h 内已触达的血氧联动记录参与去重
  const at = resolveNow()
  let spo2LinkHistory: Awaited<ReturnType<typeof loadSpo2LinkHistory>> = []
  if (needsDeviceData && data?.deviceSn) {
    try {
      const { db } = await getDb()
      spo2LinkHistory = await loadSpo2LinkHistory(db, {
        deviceSn: data.deviceSn,
        nightDate: data.nightDate,
        at,
      })
    } catch {
      // 去重历史读不到时按「未联动过」处理，不阻塞作答（AC-21 不断供）
      spo2LinkHistory = []
    }
  }
  const out = runChatTurn({
    text: b.text,
    sessionId: b.sessionId,
    profile: b.profile,
    vars: b.vars,
    session: sessionWithTier,
    // 超时按模型不可用走确定性降级模板（FR-CHAT-04 异常分支）
    modelAvailable: timedOut ? false : b.modelAvailable,
    cohort: b.cohort,
    data,
    at,
    spo2LinkHistory,
    action: b.action ?? null,
  })
  setChatSession(b.sessionId, out.session)

  // 真实首字时延：从请求到首段回答可下发（不含 ack 阶段提示）
  const firstTokenMs = Math.max(0, Date.now() - started)
  const { first, rest } = splitFirstChunk(out.text)
  const common: CommonProps = {
    user_id: b.userId,
    cohort: b.cohort,
    session_id: b.sessionId,
    app_version: APP_VERSION,
    os: 'web',
    device_model: 'SIM-100',
    ts_client: started,
    ts_server: Date.now(),
  }

  const persistence = await persistTurn(b, out, firstTokenMs)

  // 转人工：生成待确认草稿并随回答返回，确保用户可见、可追溯（AC-29）
  let handoff = null
  if (out.requiresHandoff) {
    try {
      const { db } = await getDb()
      const created = await persistChatHandoff(db, { out, sessionId: b.sessionId, text: b.text, data })
      if (created) handoff = chatHandoffView(created)
    } catch {
      // 工单落库失败不影响回答；页面可再次发起转人工
    }
  }

  const events = buildChatTurnEvents({
    common,
    out,
    firstTokenMs,
    validTurnIndex: persistence.turnIndex ?? 0,
    firstTurn: persistence.turnIndex === 1,
    entrySource: b.entrySource as EntrySource,
    clarifyRound: out.session.clarifyRounds,
    ruleVersion: defaultRegistry.ruleVersion,
  })
  // BE-02：日间命中 AR-09 或夜间命中（只落库）都要落库；重复请求只回读、不再触达/埋点
  let spo2LinkRecord: Awaited<ReturnType<typeof recordSpo2Link>> | null = null
  if (shouldHandleChatSpo2Link(out.spo2Link, out.ruleIds) && data?.deviceSn) {
    try {
      const { db } = await getDb()
      spo2LinkRecord = await recordSpo2Link(db, {
        decision: out.spo2Link!,
        deviceSn: data.deviceSn,
        userId: b.userId,
        nightDate: data.nightDate,
        at,
      })
      events.push(
        ...buildSpo2LinkEvents({
          common,
          decision: out.spo2Link!,
          record: spo2LinkRecord,
          quality: data.metrics?.quality ?? null,
          nightDate: data.nightDate,
        }),
      )
    } catch {
      // 落库失败不改变回答；下一次请求重新判定（AC-21 不断供）
      spo2LinkRecord = null
    }
  }
  // 并发/同夜重复/超过 24h 时对外回填 duplicate：文本照常回答，但不再算一次触达（复核 P1）
  const spo2Link = out.spo2Link && spo2LinkRecord
    ? applySpo2LinkRecord(out.spo2Link, spo2LinkRecord)
    : (out.spo2Link ?? null)
  if (timedOut) {
    events.push({ name: 'model_timeout', common, props: { timeout_ms: STREAM_TIMEOUT_MS } })
  }
  if (handoff) {
    const trackerEvents = [
      {
        name: 'svc_ticket_created' as const,
        common,
        props: { category: handoff.topic, priority: handoff.priority, trigger: 'user' },
      },
      {
        name: 'svc_context_persisted' as const,
        common,
        props: { success: true, elapsed_ms: 0 },
      },
    ]
    events.push(...trackerEvents)
  }

  let tracking = { written: 0, skipped: 0, failed: 0 }
  try {
    const { db } = await getDb()
    tracking = await persistTrackingEvents(db, events)
  } catch {
    // 埋点失败不影响作答
  }

  const payload: Record<string, unknown> = {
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
    auditRecorded: out.audit !== null && persistence.auditWritten,
    kb: out.kb ?? [],
    evidenceNote: out.evidenceNote ?? null,
    /** 出口「照这个做」可复用的建议标识（供下一次动作带上） */
    advice: out.adviceInfo
      ? { id: out.adviceInfo.id, scenario: out.adviceInfo.scenario }
      : null,
    /** 动作确认/二次分流/夜间问候为新增文案，按「示例数据，待审核」标注 */
    placeholder:
      b.action?.type === 'apply_advice' ||
      b.action?.type === 'device_clarify' ||
      out.placeholderCopy === true,
    ruleVersion: defaultRegistry.ruleVersion,
    firstTokenMs,
    validTurnIndex: persistence.turnIndex,
    timedOut,
    /** BE-02：血氧联动判定与落库结果（跨请求去重证据） */
    spo2Link,
    spo2LinkRecord,
    persistence: {
      messages: persistence.ok,
      audit: persistence.auditWritten,
      session: persistence.ok,
      tracking,
    },
    isPlaceholder: true,
  }

  if (b.requestId) rememberResponse(b.requestId, payload)

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (ev: StreamEvent) => controller.enqueue(encodeEvent(ev))
      send({ type: 'ack', text: STAGE_TEXT.received, stage: 'received' })
      if (timedOut) send({ type: 'stage', stage: 'timeout', text: STAGE_TEXT.timeout })
      send({ type: 'stage', stage: 'reading_data', text: STAGE_TEXT.reading_data })
      send({ type: 'stage', stage: 'generating', text: STAGE_TEXT.generating })
      send({ type: 'chunk', text: first })
      if (rest) send({ type: 'chunk', text: rest })
      send({
        type: 'final',
        payload,
        firstTokenMs,
        stages: timedOut
          ? ['received', 'timeout', 'reading_data', 'generating']
          : ['received', 'reading_data', 'generating'],
      })
      controller.close()
    },
  })

  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-stream-timeout-ms': String(STREAM_TIMEOUT_MS),
    },
  })
}
