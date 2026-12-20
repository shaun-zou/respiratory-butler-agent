/**
 * 单个工单操作：确认 / 取消 / 留言 / 预约回电 / 坐席流转（PRD HO 三/五节）。
 * 提交必须由用户显式调用 confirm，API 不会自动提交草稿。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import {
  advanceTicket,
  cancelTicket,
  confirmTicket,
  getTicket,
  recordCallback,
  recordMessage,
  type StoredHandoff,
} from '@/lib/handoff/store'
import { slaFor } from '@/lib/handoff/sla'
import { TicketTransitionError } from '@/lib/handoff/ticket'
import { APP_VERSION } from '@/lib/version'
import { TOPIC_LABELS } from '@/lib/handoff/entry'
import { defaultTracker } from '@/lib/tracking/tracker'
import { isPlaceholderActive } from '@/lib/placeholder'

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
  }
  return dbPromise
}

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('confirm') }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('message'), content: z.string().min(1) }),
  z.object({
    action: z.literal('callback'),
    phone: z.string().min(11),
    window: z.string().default('尽快'),
  }),
  z.object({
    action: z.literal('advance'),
    status: z.enum(['processing', 'resolved', 'closed', 'escalated', 'queued']),
    note: z.string().optional(),
  }),
])

function serialize(ticket: StoredHandoff) {
  return {
    ...ticket,
    topicLabel: TOPIC_LABELS[ticket.topic] ?? ticket.topic,
    sla: slaFor(ticket),
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const parsed = Body.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const { db } = await getDb()
  const before = await getTicket(db, id)
  if (!before) {
    return NextResponse.json({ error: '服务单不存在' }, { status: 404 })
  }

  try {
    const b = parsed.data
    let ticket: StoredHandoff
    if (b.action === 'confirm') ticket = await confirmTicket(db, id)
    else if (b.action === 'cancel') ticket = await cancelTicket(db, id)
    else if (b.action === 'message') ticket = await recordMessage(db, id, 'user', b.content)
    else if (b.action === 'callback') ticket = await recordCallback(db, id, b.phone, b.window)
    else ticket = await advanceTicket(db, id, b.status, new Date(), b.note)

    if (before.status !== ticket.status) {
      try {
        defaultTracker.track(
          'svc_ticket_status_changed',
          {
            user_id: 'u-local',
            cohort: 'PB-2',
            session_id: ticket.sessionId,
            app_version: APP_VERSION,
            os: 'web',
            device_model: 'SIM-100',
            ts_client: Date.now(),
            ts_server: Date.now(),
            // 按占位符台账状态计算，不在路由里硬编码
            is_placeholder: isPlaceholderActive(),
          },
          {
            from_status: before.status,
            to_status: ticket.status,
            dwell_ms: Math.max(0, ticket.updatedAt.getTime() - before.updatedAt.getTime()),
          },
        )
      } catch {
        // 埋点失败不影响用户操作
      }
    }
    return NextResponse.json({ ticket: serialize(ticket) })
  } catch (e) {
    if (e instanceof TicketTransitionError) {
      return NextResponse.json({ error: e.message }, { status: 409 })
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : '操作失败' }, { status: 400 })
  }
}
