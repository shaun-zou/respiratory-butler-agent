/**
 * 转人工工单 API（PRD V1.2 HO 二/三/五节，AC-29）。
 *
 * POST 只生成待确认草稿；PATCH 由用户显式确认/取消/留言/预约回电。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { desc, eq } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { messages as messagesTable, nights as nightsTable } from '@/lib/db/schema'
import { buildHandoffContext, type HandoffMessage, type HandoffNightSummary } from '@/lib/handoff/context'
import { createDraft, expireStaleDrafts, listTickets, type StoredHandoff } from '@/lib/handoff/store'
import { slaFor } from '@/lib/handoff/sla'
import { serviceWindowState } from '@/lib/handoff/service-window'
import { isMinimalMode } from '@/lib/rules/night-window'
import { resolveNow } from '@/lib/ui/clock'
import { TOPIC_LABELS } from '@/lib/handoff/entry'
import { defaultTracker } from '@/lib/tracking/tracker'
import { isPlaceholderActive, placeholderStatus } from '@/lib/placeholder'
import type { DisclaimerId, DispositionTier } from '@/lib/types'
import { APP_VERSION } from '@/lib/version'

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
  }
  return dbPromise
}

const CreateBody = z.object({
  sessionId: z.string().min(1),
  topic: z.string().default('general'),
  trigger: z.enum(['user', 'rule', 'ai']).default('user'),
  priority: z.enum(['urgent', 'high', 'normal']).default('normal'),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
        at: z.string().transform((s) => new Date(s)),
      }),
    )
    .optional(),
  nights: z
    .array(
      z.object({
        nightDate: z.string(),
        usageMinutes: z.number(),
        ahi: z.number().nullable(),
        leakP95: z.number().nullable(),
        quality: z.string(),
      }),
    )
    .optional(),
  device: z.object({ model: z.string(), firmware: z.string() }).nullable().optional(),
  tier: z.enum(['LB-1', 'LB-2', 'LB-3', 'LB-4']).nullable().optional(),
  ruleIds: z.array(z.string()).optional(),
  disclaimers: z.array(z.string()).optional(),
  aiActions: z.array(z.string()).optional(),
  userRejections: z.array(z.string()).optional(),
  emotionalFlag: z.boolean().optional(),
  userExpectation: z.string().nullable().optional(),
  recommendedAction: z.string().nullable().optional(),
  text: z.string().optional(),
})

async function loadSessionContext(sessionId: string) {
  const { db } = await getDb()
  const rows = await db
    .select()
    .from(messagesTable)
    .where(eq(messagesTable.sessionId, sessionId))
    .orderBy(desc(messagesTable.createdAt))
    .limit(10)
  const recent = rows.reverse()
  const recentMessages: HandoffMessage[] = recent.map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content,
    at: m.createdAt,
  }))
  const lastTier =
    [...recent].reverse().find((m) => m.tier !== null)?.tier as DispositionTier | undefined

  const nightRows = await db.select().from(nightsTable).orderBy(desc(nightsTable.nightDate)).limit(7)
  const recentNights: HandoffNightSummary[] = nightRows.map((n) => ({
    nightDate: n.nightDate,
    usageMinutes: n.usageMinutes,
    ahi: n.ahi,
    leakP95: n.leakP95,
    quality: n.quality,
  }))
  return { recentMessages, recentNights, lastTier, db }
}

function serialize(ticket: StoredHandoff) {
  return {
    ...ticket,
    topicLabel: TOPIC_LABELS[ticket.topic] ?? ticket.topic,
    sla: slaFor(ticket),
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const sessionId = searchParams.get('sessionId')
  if (!sessionId) {
    return NextResponse.json({ error: '缺少 sessionId' }, { status: 400 })
  }
  const { db } = await getDb()
  await expireStaleDrafts(db)
  const tickets = await listTickets(db, sessionId)
  // PG-18：非服务时段只留留言与预约回电，页面据此收起转接按钮
  // 夜间极简态（23:00–06:00）页面换成夜间主题与精简版式，时间口径与守卫一致（APP_NOW）
  const now = resolveNow()
  return NextResponse.json({
    tickets: tickets.map(serialize),
    serviceWindow: serviceWindowState(now),
    night: isMinimalMode(now),
    // 台账三态：详情页可据此区分「已确认 / 模拟确认 / 示例数据，待审核」，不改全局徽标文案
    placeholderStatus: placeholderStatus(),
  })
}

export async function POST(req: Request) {
  const parsed = CreateBody.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const b = parsed.data
  const loaded = await loadSessionContext(b.sessionId)

  const context = buildHandoffContext({
    sessionId: b.sessionId,
    trigger: b.trigger,
    topic: b.topic,
    messages: b.messages ?? loaded.recentMessages,
    nights: b.nights ?? loaded.recentNights,
    device: b.device ?? null,
    tier: b.tier ?? loaded.lastTier ?? 'LB-1',
    hitRuleIds: b.ruleIds ?? [],
    disclaimerIds: (b.disclaimers ?? ['SA-5']) as DisclaimerId[],
    aiActions: b.aiActions ?? ['已展示转人工入口'],
    userRejections: b.userRejections ?? [],
    emotionalFlag: b.emotionalFlag ?? false,
    plan: null,
  })

  const { ticket, merged } = await createDraft(loaded.db, {
    sessionId: b.sessionId,
    topic: b.topic,
    trigger: b.trigger,
    priority: b.priority,
    context,
    userExpectation: b.userExpectation ?? '希望人工协助处理',
    recommendedAction: b.recommendedAction ?? '人工了解诉求并给出下一步',
  })

  const common = {
    user_id: 'u-local',
    cohort: 'PB-2' as const,
    session_id: b.sessionId,
    app_version: APP_VERSION,
    os: 'web',
    device_model: b.device?.model ?? 'SIM-100',
    ts_client: Date.now(),
    ts_server: Date.now(),
    // 按占位符台账状态计算，不在路由里硬编码（生产门禁：pending=0 时自动为 false）
    is_placeholder: isPlaceholderActive(),
  }
  try {
    if (!merged) {
      defaultTracker.track('svc_ticket_created', common, {
        category: ticket.topic,
        priority: ticket.priority,
        trigger: ticket.trigger,
      })
      defaultTracker.track('svc_handoff_started', common, { trigger: ticket.trigger })
    }
    defaultTracker.track('svc_context_persisted', common, { success: true, elapsed_ms: 0 })
  } catch {
    // 埋点失败不影响工单草稿返回
  }

  return NextResponse.json({
    ticket: serialize(ticket),
    merged,
    notice: merged
      ? `同一议题已合并到人工服务单 ${ticket.id}，确认后才会提交。`
      : `人工服务单草稿 ${ticket.id} 已生成，提交前需要你确认；24 小时未确认自动失效。`,
  })
}
